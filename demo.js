"use strict";
// Fictional, intentionally short public identifiers for the training scenario.
const Demo = (() => {
  const keys = ["ALDER","BRIAR","CEDAR","DELTA","EMBER","FLINT","GROVE","HAZEL","INDIGO","JADE","KITE","LUMEN","MAPLE","NORTH"];
  function snapshot(block,order,emissions,inactive) {
    const total = emissions.reduce((a,b)=>a+b);
    return {network:"demo",netuid:17,block,
      neurons:order.map((k,uid)=>({uid,hotkey:"test_"+keys[k],active:!inactive.includes(k),
        incentive:emissions[uid]/total,emission:emissions[uid]*10000000}))};
  }
  const before = snapshot(9241720,[0,1,2,3,4,5,6,7,8,9,10,11],[5,17,15,23,4,13,8,95,2,12,9,28],[2,9]);
  const after  = snapshot(9242080,[0,1,2,5,4,3,6,12,8,9,10,11],[5,17,15,14,4,22,8,5,2,12,9,28],[2,6]);
  return {before,after};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Demo;

