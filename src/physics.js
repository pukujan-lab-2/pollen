// Distances in millimetres, time in seconds. The planner never calls these functions.
export const gravity=9810;
export const flight=height=>Math.sqrt(2*height/gravity);
export function landing({x,v,h},ms){
 const dx=x+v*(ms/1000+flight(h));
 return {dx,ms,hit:Math.abs(dx)<=14};
}
