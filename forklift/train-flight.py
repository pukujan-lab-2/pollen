"""Small joint embedding predictor for free flight, ground contact and rolling.
The simulator generates examples offline. No mass, grip or world state is an input.
"""
import json,subprocess,pathlib
import torch,numpy as np
from torch import nn
root=pathlib.Path(__file__).resolve().parent
torch.set_num_threads(1)
torch.manual_seed(808)
raw=subprocess.check_output(['node',root/'flight-samples.mjs'])
X=torch.tensor(np.frombuffer(raw,dtype='<f4').reshape(-1,15).copy())
enc=nn.Sequential(nn.Linear(4,24),nn.SiLU(),nn.Linear(24,6))
pred=nn.Sequential(nn.Linear(15,64),nn.SiLU(),nn.Linear(64,64),nn.SiLU(),nn.Linear(64,6))
# Keep a non-collapsed representation of position and velocity; discard at export.
recon=nn.Linear(6,4)
opt=torch.optim.AdamW([*enc.parameters(),*pred.parameters(),*recon.parameters()],lr=.003)
def estimate(a,b,t):return b+pred(torch.cat([b,b-a,t],1))
def encoder(x):return enc(torch.cat([x[:,:4],x[:,4:8],x[:,11:]])).chunk(3)
print('Training rows',len(X))
for epoch in range(104):
    if epoch in [62,89,98]:opt.param_groups[0]['lr']*=.32
    for index in torch.randperm(len(X)).split(512):
        x=X[index]
        a,b,y=encoder(x)
        yh=estimate(a,b,x[:,8:11])
        z=torch.cat([a,b,y])
        aux=(recon(z)-torch.cat([x[:,:4],x[:,4:8],x[:,11:]])).square().mean()
        cov=torch.cov(z.T)
        var=(.39-(cov.diag()+1e-5).sqrt()).relu().mean()
        loss=(yh-y.detach()).square().mean()+.36*aux+.05*var+.002*(cov-torch.diag(cov.diag())).square().mean()
        opt.zero_grad(set_to_none=True);loss.backward();opt.step()
    if epoch%25==0:print(epoch,loss.item())
with torch.no_grad():
    a,b,y=encoder(X)
    M=torch.cat([y,torch.ones(len(X),1)],1).double()
    beta=torch.linalg.solve(M.T@M+.001*torch.eye(7),M.T@X[:,11:].double()).float()
    def save(net):
        return [[[round(f,7) for f in row] for row in layer.weight.tolist()]+[[round(f,7) for f in layer.bias.tolist()]] for layer in net if isinstance(layer,nn.Linear)]
    def layers(net):return [[a[:-1],a[-1]] for a in save(net)]
    model=dict(encoder=layers(enc),predictor=layers(pred),readout=[[beta[:-1].T.tolist(),beta[-1].tolist()]])
    out=estimate(a,b,X[:,8:11])@beta[:-1]+beta[-1]
    record={'input':X[:6,:11].tolist(),'expected':out[:6].tolist()}
    (root/'flight-parity.json').write_text(json.dumps(record,separators=(',',':'))+chr(10))
    (root.parent/'caretaker'/'flight-weights.mjs').write_text('export default '+json.dumps(model,separators=(',',':'))+';'+chr(10))
    print('Finished', (out-X[:,11:]).abs().mean(0))
