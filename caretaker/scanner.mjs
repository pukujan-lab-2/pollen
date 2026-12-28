import jsQR from 'jsqr';
import {qrImage,parseParcel,parcelURL} from './qr.mjs';
const decoded=new Map();
// Successful repeated reads of a stationary print share the decoded raster.
// Visibility, angle and range are checked anew for every observation.
export function scanPrint(parcel){
  const key=parcelURL(parcel);
  if(!decoded.has(key)){
    const {pixels,width}=qrImage(parcel);
    const result=jsQR(pixels,width,width,{inversionAttempts:'dontInvert'});
    if(decoded.size>64)decoded.delete(decoded.keys().next().value);
    decoded.set(key,result?parseParcel(result.data):null);
  }
  return decoded.get(key);
}
