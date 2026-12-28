// Model boundary. The only inputs are three observed marker locations.
// The learned JEPA gets a time horizon, never an itinerary, random seed or timer.
import net from './worker-weights.mjs';
import {predictor} from './forecaster.mjs';
import {crossing,features,leadInput} from './inspector.mjs';
const predict=predictor(net);
export const workerModel='floor-patrol-jepa-2';
export function predictWalk(past,recent,now){
  const estimate=predict(features(past,recent),features(recent,now));
  return [.25,.5,.75,1,1.25,1.5].map(lead=>{
    const [x,dz]=estimate(leadInput(lead));
    return {lead,x:Math.max(-7,Math.min(7,x)),z:crossing+Math.max(-4.5,Math.min(4.5,dz))};
  });
}
