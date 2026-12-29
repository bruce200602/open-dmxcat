// OpenDMXcat V1 Semi-Modular Enclosure (Tuned for JLCPCB / Sanweihou MJF PA12 Black Nylon)
// Fits: ESP32-S3-DevKitC-1 (up to 64x28.6mm) + MAX3485 3.3V module + MH-CD42 5V LiPo charger
//       + 602548 / 502540 flat LiPo (up to 52x26.5x6.8mm) + Neutrik D-series 5-pin Female XLR
// Outer envelope: 118 mm (L) x 35 mm (W) x 28 mm (H), wall = 2.2 mm, MJF clearance = 0.30 mm
//
// Export individual STLs via OpenSCAD CLI:
//   openscad -D 'part="bottom"' -o stl/open_dmxcat_v1_bottom.stl open_dmxcat_v1_mjf.scad
//   openscad -D 'part="top"'    -o stl/open_dmxcat_v1_top.stl    open_dmxcat_v1_mjf.scad
//   openscad -D 'part="front"'  -o stl/open_dmxcat_v1_xlr5_front.stl open_dmxcat_v1_mjf.scad
//   openscad -D 'part="button"' -o stl/open_dmxcat_v1_button_cap.stl open_dmxcat_v1_mjf.scad

$fn = 64;

// Part selector: "assembly", "bottom", "top", "front", "button"
part = "assembly";

// Outer dimensions (mm)
len_x   = 118.0;
wid_y   = 35.0;
hgt_z   = 28.0;
wall    = 2.2;
corner  = 5.5;
tol     = 0.30;  // MJF PA12 nylon sliding fit tolerance

// Split height: bottom shell height + top lid height = hgt_z
bot_h   = 23.5;
top_h   = hgt_z - bot_h;  // 4.5 mm

// Neutrik D-series / NC5FD-L-1 5-pin XLR panel cutout (front replaceable plate)
xlr_bore    = 23.8;   // Standard Neutrik D-series rear panel bore
xlr_m3_dx   = 9.5;    // Diagonal M3 mount hole offsets (19 mm x 24 mm pattern)
xlr_m3_dz   = 12.0;   // Note: trimmed slightly inside compact front bezel
front_slot_x = 3.2;   // Front modular plate slot position from X = 0
front_thick  = 2.6;

// M2.5 heat-set brass insert bosses (OD 3.5 mm x L 4.0 mm -> hole 3.3 mm)
boss_positions = [
    [22.0, wall + 3.2],
    [22.0, wid_y - wall - 3.2],
    [104.0, wall + 3.2],
    [104.0, wid_y - wall - 3.2]
];

module rounded_body(x, y, z, r) {
    hull() {
        for (dx = [r, x - r], dy = [r, y - r]) {
            translate([dx, dy, 0]) cylinder(h = z, r = r);
        }
    }
}

module bottom_shell() {
    difference() {
        union() {
            rounded_body(len_x, wid_y, bot_h, corner);

            // Tail carabiner / lanyard loop (away from XLR end)
            translate([len_x - 1.5, wid_y / 2, 3.0])
                difference() {
                    cylinder(h = 6.5, r = 7.5);
                    translate([0, 0, -1]) cylinder(h = 8.5, r = 4.2);
                }

            // Textured grip ribs along both side flanks (embedded 0.6mm into wall)
            for (gx = [34 : 3.2 : 82]) {
                translate([gx, -0.45, 5.5]) cube([1.4, 1.2, 12.0]);
                translate([gx, wid_y - 0.75, 5.5]) cube([1.4, 1.2, 12.0]);
            }
        }

        // Main internal cavity (starts behind front replaceable XLR plate)
        translate([front_slot_x + front_thick, wall, wall])
            rounded_body(len_x - (front_slot_x + front_thick) - wall, wid_y - 2 * wall, bot_h + 2, corner - 1.8);

        // Open front bay for modular XLR-5 faceplate drop-in slot
        translate([-1, wall + 0.4, wall + 0.4])
            cube([front_slot_x + front_thick + 2, wid_y - 2 * (wall + 0.4), bot_h + 2]);

        // Side groove retaining the replaceable front XLR plate
        translate([front_slot_x - tol / 2, wall - 1.0, wall - 0.8])
            cube([front_thick + tol, wid_y - 2 * (wall - 1.0), bot_h + 2]);

        // Side USB-C charge port cutout for MH-CD42 near tail end (Y = 0 side)
        translate([len_x - 22.0, -1.5, 6.2])
            cube([11.0, wall + 3.0, 5.0]);

        // Side USB-C data/debug cutout for ESP32-S3-DevKitC-1 (Y = 0 side, upper tier)
        translate([len_x - 36.0, -1.5, 13.5])
            cube([11.0, wall + 3.0, 5.0]);

        // Opposite-side 120-ohm termination slide switch cutout (Y = wid_y side)
        translate([28.0, wid_y - wall - 1.0, 12.0])
            cube([9.0, wall + 3.0, 4.4]);

        // End-fire white flashlight LED lens aperture on tail end (X = len_x)
        translate([len_x - wall - 1.5, wid_y / 2, 16.5])
            rotate([0, 90, 0])
                cylinder(h = wall + 4.0, d = 5.4);

        // Subtle side ventilation / battery status peephole near MH-CD42 LEDs
        translate([len_x - 16.5, wid_y - wall - 1.0, 8.0])
            cube([6.5, wall + 3.0, 2.2]);
    }

    // Internal snap-in LiPo battery retention walls (embedded 0.5mm into floor & side walls)
    translate([30.0, wall - 0.5, wall - 0.5]) cube([1.6, wid_y - 2 * wall + 1.0, 7.0]);
    translate([84.0, wall - 0.5, wall - 0.5]) cube([1.6, wid_y - 2 * wall + 1.0, 7.0]);

    // Carrier PCB support ledges (embedded 0.5mm into side walls, at Z = wall + 6.8 mm)
    translate([28.0, wall - 0.5, wall + 6.8]) cube([72.0, 2.3, 1.8]);
    translate([28.0, wid_y - wall - 1.8, wall + 6.8]) cube([72.0, 2.3, 1.8]);

    // 4x M2.5 brass heat-set insert bosses (embedded 0.5mm into floor, hole = 3.3 mm for OD 3.5 mm M2.5 insert)
    for (p = boss_positions) {
        translate([p[0], p[1], wall - 0.5])
            difference() {
                cylinder(h = bot_h - wall, d = 6.0);
                translate([0, 0, bot_h - wall - 5.5]) cylinder(h = 6.5, d = 3.3);
            }
    }
}

module top_shell() {
    difference() {
        union() {
            rounded_body(len_x, wid_y, top_h, corner);
            // Alignment lip that nests cleanly inside bottom shell
            translate([front_slot_x + front_thick + tol, wall + tol, -2.0])
                rounded_body(
                    len_x - (front_slot_x + front_thick) - wall - 2 * tol,
                    wid_y - 2 * (wall + tol),
                    2.2,
                    corner - 1.8
                );
        }

        // Hollow lip center
        translate([front_slot_x + front_thick + 2.2, wall + 2.2, -3.0])
            rounded_body(
                len_x - (front_slot_x + front_thick) - wall - 4.4,
                wid_y - 2 * (wall + 2.2),
                3.6,
                corner - 2.6
            );

        // Multi-function / Power button aperture (with 0.3 mm MJF clearance)
        translate([74.0, wid_y / 2, -3.0])
            cylinder(h = top_h + 5.0, d = 8.8);

        // Recessed button cap retaining counterbore on underside
        translate([74.0, wid_y / 2, -2.5])
            cylinder(h = 4.0, d = 11.4);

        // Status RGB LED light-pipe hole (aligned over DevKitC-1 WS2812B area)
        translate([61.0, wid_y / 2, -3.0])
            cylinder(h = top_h + 5.0, d = 3.2);

        // Piezo "Find Me" buzzer 3-slot acoustic grille
        for (dy = [-3.6, 0, 3.6]) {
            translate([89.0, wid_y / 2 + dy, -3.0])
                hull() {
                    translate([-2.0, 0, 0]) cylinder(h = top_h + 5.0, d = 1.6);
                    translate([2.0, 0, 0]) cylinder(h = top_h + 5.0, d = 1.6);
                }
        }

        // Recessed "OpenDMXcat" top branding (0.7 mm deep, crisp in MJF PA12)
        translate([34.0, wid_y / 2, top_h - 0.7])
            linear_extrude(1.0)
                text("OpenDMXcat", size = 4.8, halign = "center", valign = "center", font = "Liberation Sans:style=Bold");

        // 4x M2.5 countersunk lid screw holes
        for (p = boss_positions) {
            translate([p[0], p[1], -3.0]) cylinder(h = top_h + 5.0, d = 2.8);
            translate([p[0], p[1], top_h - 1.9]) cylinder(h = 2.1, d1 = 2.8, d2 = 5.4);
        }
    }
}

module xlr5_front_plate() {
    // Drop-in replaceable front module plate (swap between 5-pin XLR, 3-pin XLR, or isolated head)
    plate_w = wid_y - 2 * (wall - 0.85) - tol;
    plate_h = bot_h - (wall - 0.6) - tol;
    difference() {
        cube([front_thick, plate_w, plate_h]);

        // 5-pin XLR female socket bore (20.4 mm for NC5FAH / panel barrel)
        translate([-1.0, plate_w / 2, plate_h / 2])
            rotate([0, 90, 0])
                cylinder(h = front_thick + 2.0, d = 20.6);

        // 2x M3 panel-mount screw holes (standard diagonal Neutrik 19x19mm compact pattern)
        for (s = [-1, 1]) {
            translate([-1.0, plate_w / 2 + s * 9.5, plate_h / 2 + s * 8.2])
                rotate([0, 90, 0])
                    cylinder(h = front_thick + 2.0, d = 3.2);
        }
    }
}

module button_cap() {
    // Captive tactile button plunger with 0.3 mm radial clearance for MJF PA12
    union() {
        cylinder(h = 1.4, d = 10.6);  // Underside retention flange
        cylinder(h = 5.4, d = 8.1);   // Tactile plunger cap protruding 0.9 mm above top shell
    }
}

if (part == "bottom") {
    bottom_shell();
} else if (part == "top") {
    // Print upside-down flat on top face for clean MJF finish
    translate([0, wid_y, top_h]) rotate([180, 0, 0]) top_shell();
} else if (part == "front") {
    xlr5_front_plate();
} else if (part == "button") {
    button_cap();
} else {
    // Exploded assembly preview
    bottom_shell();
    translate([0, 0, bot_h + 10]) top_shell();
    translate([-12, wall - 0.85 + tol / 2, wall - 0.6 + tol / 2]) xlr5_front_plate();
    translate([74.0, wid_y / 2, bot_h + 18]) button_cap();
}
