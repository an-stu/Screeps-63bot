export default {
    name: "outer-plan-matrix",
    description: "E58S29 pair and single hybrid across RCL capacities",
    seed: 1, ticks: 2, alwaysVisible: true,
    bundle: "./fixtures/matrix-bot.js",
    rooms: [{name:"W1N1", terrain:{kind:"flat"}, controller:{level:6, pos:[25,25]},
        structures:[{type:"spawn",pos:[24,25],energy:300}], creeps:[{name:"owner",body:["move"],pos:[24,24]}]}],
    asserts:[{kind:"noErrors"}],
}
