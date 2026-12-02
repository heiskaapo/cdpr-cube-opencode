// Postprocessor: Bungard CCD2 MTC (RoutePro3000)
// Linearized metric ISO G-code (G21 G90) ready for RoutePro3000 or HPGL (.plt) conversion.

var post = {
    name: "Bungard CCD2 (RoutePro3000)",
    description: "Metric linearized G-code for Bungard CCD2 MTC (63,000 RPM spindle, linear chords for clean HPGL .plt conversion).",
    extension: "nc",
    comment: ";",
    arcs: "linear",
    arcTolerance: 0.02,
    format: {
        milling: { linear: "G+X?Y?Z?F?", arc: "G+X?Y?Z?F?" },
        laser:   { linear: "G+X?Y?Z?F?", arc: "G+X?Y?Z?F?" },
    },
    lineNumbers: false,

    header: function(ctx) {
        return [
            "; Bungard CCD2 MTC / RoutePro3000",
            "G21 G17 G90",
            "M3 S" + (ctx.spindleSpeed || 63000),
        ];
    },
    footer: function(ctx) {
        return ["G0 Z5.0", "M5", "M30"];
    },
    spindleOn:  function(ctx) { return "M3 S" + (ctx.spindleSpeed || 63000); },
    spindleOff: "M5",
    laserOn:    function(ctx, dynamic) { return dynamic ? "M4" : "M3"; },
    laserOff:   "M5",
};
