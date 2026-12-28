import net from './fit-weights.mjs';
import {predictor} from './forecaster.mjs';
import {sight,fitAction,opening,side} from './slots.mjs';

const project=predictor(net);
export const estimateFit=obs=>project(obs,obs);
export const lifts=[.24,.20,.16,.12,.08],minClearance=4.5;
// Only a measured profile and proposed fork movement enter the predictor.
// A second, independent hard stop in the simulator validates each transfer.
export function chooseLift(height,space=opening-height,width=side){
  const run=estimateFit(sight(height,space,width,0));
  const options=lifts.map(lift=>({lift,cm:run(fitAction(lift))[0]}));
  const pick=options.find(q=>q.cm>=minClearance);
  return pick?{height,lift:pick.lift,cm:pick.cm,high:options[0].cm}:null;
}
