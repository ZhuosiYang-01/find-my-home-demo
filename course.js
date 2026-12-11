import {evaluate,defaultDestination} from './engine.js?v=121d03e021a0';
export function courseInventory(snapshot,destination=defaultDestination){
  const sameDestination=destination.coordinates.join(',')===snapshot.destination?.coordinates.join(',');
  return (snapshot.buildings||[]).flatMap(building=>{
    const published=building.officialOffers?.length?building.officialOffers:building.offers;
    const offers=published?.length?published:[{
      id:building.id+'-lead',buildingId:building.id,name:building.name,
      unit:'Building lead, current offer unverified',address:building.address,
      sources:building.sources,type:'unknown',baseRent:null,monthlyKnown:null,
      furnished:'unknown',inUnitLaundry:'unknown',occupancy:'unknown',
      dataNotes:['No verified unit quote is saved for this building.']
    }];
    return offers.map(offer=>({
      ...offer,lat:building.lat??null,lng:building.lng??null,
      sourceKind:'course-catalog',status:'needs-verification',
      liveRoute:sameDestination?building.commute:null,
      walkMinutes:sameDestination&&building.commute?Math.ceil(building.commute.duration/60):null,
      access:building.access||{},amenities:{},
      checkedAt:offer.snapshotDate||snapshot.preparedAt,allInVerified:false,
      requiresOfficialPrice:snapshot.priceAudit?.policy==='official-price-required'
    }));
  });
}
export function courseAccess(catalog){
  return Object.fromEntries(catalog.map(home=>[[home.lng,home.lat].join(','),
    Object.fromEntries(Object.entries(home.access||{}).filter(([,value])=>value.best)
      .map(([category,value])=>[category,{...value.best,coverageComplete:value.coverageComplete}]))
  ]));
}
export function courseReport(profile,snapshot,destination=defaultDestination){
  const catalog=courseInventory(snapshot,destination);
  const access=courseAccess(catalog);
  return {catalog,access,evaluation:evaluate(profile,access,catalog)};
}
export const preferencePresets={
  price:{price:70,commute:20,amenities:10},
  commute:{price:20,commute:70,amenities:10},
  amenities:{price:20,commute:20,amenities:60}
};
