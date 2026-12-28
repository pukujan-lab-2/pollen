"""Train a small joint embedding predictor on the CPU, then calibrate its readout."""
from pathlib import Path
import json, subprocess, time, sys
route = '--aisle' in sys.argv
worker = '--worker' in sys.argv
fit = '--fit' in sys.argv
import torch
import numpy as np
from torch import nn
root = Path(__file__).resolve().parent
torch.manual_seed(117)
torch.set_num_threads(1)
torch.use_deterministic_algorithms(True)
start = time.time()
data = subprocess.check_output(['node', root/('fit-samples.mjs' if fit else 'worker-samples.mjs' if worker else 'aisle-samples.mjs' if route else 'samples.mjs')])
D = torch.from_numpy(np.frombuffer(data, dtype='<f4').copy().reshape(-1, 18 if worker or fit else 15))
# No position targets enter training of E or P. The same E sees both views.
dim = 4 if worker or fit else 3
fields = [dim,dim,3,dim]
enc = nn.Sequential(nn.Linear(dim,16),nn.SiLU(),nn.Linear(16,4))
pred = nn.Sequential(nn.Linear(11,32),nn.SiLU(),nn.Linear(32,32),nn.SiLU(),nn.Linear(32,4))
# Preserve both axes of a walker even when it pauses or turns. This auxiliary
# decoder reconstructs only the current observation. It is dropped at export.
rebuild = nn.Linear(4,4) if worker or fit else None
parameters = [*enc.parameters(),*pred.parameters()]
if worker or fit: parameters.extend(rebuild.parameters())
opt = torch.optim.AdamW(parameters,lr=.004)
def predict(prev,now,a):
    return now+pred(torch.cat((now,(now-prev)*4,a),1))
for epoch in range(90):
    if epoch in [56,77]: opt.param_groups[0]['lr'] *= .35
    for i in torch.randperm(len(D)).split(384):
        old,now,a,future = D[i,:sum(fields)].split(fields,1)
        p,c,y = enc(torch.cat((old,now,future))).chunk(3)
        yh = predict(p,c,a)
        # Prediction plus a variance floor and covariance penalty to resist collapse.
        feats = torch.cat([c,y])
        cov = torch.cov(feats.T)
        var = (1-(cov.diag()+1e-4).sqrt()).relu().mean()
        off = (cov-torch.diag(cov.diag())).square().mean()
        error = (yh-y).square().mean()
        loss = error + .09*var + .018*off
        if worker or fit: loss = loss + .55*(rebuild(c)-now).square().mean()
        opt.zero_grad()
        loss.backward()
        opt.step()
    if epoch%20 == 0: print(epoch,error.item(),var.item())
with torch.no_grad():
    old,now,a,future,xyz = D.split(fields+[3],1)
    z = enc(future)
    # Least squares calibration of a frozen embedding. One quadratic probe.
    def poly(z):
        return torch.cat([z]+[z[:,i:i+1]*z[:,j:j+1] for i in range(4) for j in range(i+1)],1)
    u = poly(z)
    X = torch.cat([u,torch.ones_like(u[:,:1])],1).double()
    beta = torch.linalg.solve(X.T@X+.5*torch.eye(15), X.T@xyz.double()).float()
    yp = predict(enc(old),enc(now),a)
    out = poly(yp)@beta[:-1]+beta[-1]
    print('embedding std',z.std(0),'train MAE', (out-xyz).abs().mean(0))
    def export(net):
        return [[layer.weight.tolist(),layer.bias.tolist()] for layer in net if isinstance(layer,nn.Linear)]
    model = dict(encoder=export(enc),predictor=export(pred),probe=[[beta[:-1].T.tolist(),beta[-1].tolist()]])
    parity = dict(inputs=D[0,:2*dim+3].tolist(),expected=out[0].tolist())
(root/('fit-parity.json' if fit else 'worker-parity.json' if worker else 'aisle-parity.json' if route else 'parity.json')).write_text(json.dumps(parity)+'\n')
(root.parent/'caretaker'/('fit-weights.mjs' if fit else 'worker-weights.mjs' if worker else 'aisle-weights.mjs' if route else 'fork-weights.mjs')).write_text('export default '+json.dumps(model,separators=(',',':'))+';\n')
print('CPU seconds', round(time.time()-start,2))
