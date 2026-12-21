const zone = {minX:31,maxX:45,minY:28,maxY:39};
const fortress = {safeZone:zone, perimeterTiles:["31,31","35,31","36,31","37,31","45,28"]};
const squareExits = {W31N55:{x:38,y:0,staging:{x:37,y:4}},W31N56:{x:49,y:46},W30N56:{x:6,y:49}};
const route = {
    safeZone:zone, watchRooms:["W30N51"], squareExits,
    originRoute:["W31N55","W31N56","W30N56","W30N55","W30N54","W30N53","W30N52","W30N51","W30N50"],
    muster:{W31N55:{x:2,y:14},W31N56:{x:41,y:47},W30N56:{x:1,y:45},W30N55:{x:5,y:1}},
    originExits:{...squareExits,W30N55:{x:12,y:49},W30N54:{x:18,y:49},W30N53:{x:8,y:49},W30N52:{x:3,y:49},W30N51:{x:22,y:49}},
    landingExits:{W30N50:{x:12,y:0}},
};
module.exports = {zone, fortress, route};
