'use strict';
function collectPushTargets(devices, user = {}, excludeDeviceIds = []) {
 const excluded=new Set(excludeDeviceIds), seen=new Set(), targets=[];
 const add=(deviceId,subscription,ref)=>{
  if(excluded.has(deviceId)||!String(subscription?.endpoint||'').startsWith('https://')||!subscription?.keys?.p256dh||!subscription?.keys?.auth||seen.has(subscription.endpoint))return;
  seen.add(subscription.endpoint);targets.push({deviceId,subscription,ref});
 };
 for(const device of devices) add(device.id,device.data(),device.ref);
 if(!excluded.has('legacy'))for(const field of ['pushSubscription','subscription'])add('legacy-'+field,user[field],null);
 return targets;
}
module.exports={collectPushTargets};
