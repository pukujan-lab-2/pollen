import net from './fit-weights.mjs';
import {predictor} from './forecaster.mjs';
import {sight,fitAction,opening,side} from './slots.mjs';

const project=predictor(net);
export const estimateFit=obs=>project(obs,obs);
export const lifts=[.24,.20,.16,.12,.08],minClearance=4.5;
// Only a measured profile and proposed fork movement enter the predictor.
// A second, independent hard stop in the simulator validates each transfer.
export function chooseLift(height,space=opening-height,width=side,report=false){
  const run=estimateFit(sight(height,space,width,0));
  const options=lifts.map(lift=>({lift,cm:run(fitAction(lift))[0]}));
  const pick=options.find(q=>q.cm>=minClearance);
  if(!pick)return null;
  const fit={height,lift:pick.lift,cm:pick.cm,high:options[0].cm};
  // Keep the five alternatives in the private run, off the shared feed.
  if(report)Object.assign(fit,{options,space,minClearance});
  return fit;
}
