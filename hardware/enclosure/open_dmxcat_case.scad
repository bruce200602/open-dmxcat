// OpenDMXcat Slim Pocket Stick Enclosure (DMXcat-Inspired Form Factor)
// Outer size: 98 mm (L) x 31 mm (W) x 24.5 mm (H) — fits palm, tool pouch, or hangs on XLR
// Internal stack: Inline Neutrik 5-pin XLR + 28x68mm PCB (or XIAO ESP32S3 + mini RS-485)
//                 + 502540 500-600mAh LiPo battery under PCB + top-end USB-C + Flashlight + Buzzer
// Print in PETG/ABS, 0.2 mm layers, 25% gyroid infill, 4x M2x6 screws.

$fn = 48;

// Compact DMXcat-style envelope (mm)
len_x   = 98;    // Comparable to DMXcat (~106 mm)
wid_y   = 31;    // Slim grip width (DMXcat ~33 mm)
hgt_z   = 24.5;  // Matches 20.5 mm XLR barrel + walls
wall    = 2.0;
corner  = 6.0;

// Feature cutouts (mm)
xlr_dia     = 20.2;  // Neutrik NC5FAH / 5-pin XLR barrel bay
usbc_w      = 9.4;
usbc_h      = 3.6;
torch_dia   = 5.2;   // End-fire worklight LED
btn_dia     = 6.2;   // Top multi-function / power button
led_dia     = 2.8;   // Status RGB light pipe
buzzer_dia  = 9.2;   // 9mm passive/active piezo acoustic port
sw_w        = 8.0;   // 120-ohm termination slide switch
sw_h        = 3.8;

// "both", "bottom", "top"
part = "both";

module slim_capsule(x, y, z, r) {
    hull() {
        for (dx = [r, x - r], dy = [r, y - r]) {
            translate([dx, dy, 0]) cylinder(h = z, r = r);
        }
    }
}

module bottom_shell() {
    difference() {
        union() {
            slim_capsule(len_x, wid_y, hgt_z - 3.5, corner);
            // Integrated carabiner / lanyard loop on tail end (away from XLR)
            translate([len_x - 1, wid_y / 2, 3.0])
                difference() {
                    cylinder(h = 5.0, r = 6.5);
                    translate([0, 0, -1]) cylinder(h = 7.0, r = 3.6);
                }
            // Low-profile belt / truss clip ribs on bottom face
            for (cx = [36, 72]) {
                translate([cx, wid_y / 2 - 6, -1.6])
                    cube([3.2, 12, 1.8]);
            }
        }

        // Main internal bay (front 24mm = XLR barrel, middle 44mm = 502540 LiPo + PCB, tail 26mm = RF/USB-C)
        translate([wall, wall, wall])
            slim_capsule(len_x - 2 * wall, wid_y - 2 * wall, hgt_z, corner - 1.5);

        // 5-pin XLR front bore (X = 0)
        translate([-1, wid_y / 2, hgt_z / 2 - 0.5])
            rotate([0, 90, 0])
                cylinder(h = wall + 4, d = xlr_dia);

        // Side USB-C charge/data port near tail end
        translate([len_x - 17, -1, 7.0])
            cube([usbc_w, wall + 3, usbc_h]);

        // Opposite-side 120-ohm termination switch
        translate([34, wid_y - wall - 1, 8.0])
            cube([sw_w, wall + 3, sw_h]);

        // End-fire flashlight LED on tail end (X = len_x)
        translate([len_x - wall - 1, wid_y / 2, 14.5])
            rotate([0, 90, 0])
                cylinder(h = wall + 4, d = torch_dia);
    }

    // Internal battery retention cradle walls for 502540 LiPo (40 x 25 x 5 mm)
    translate([28, wall + 0.6, wall]) cube([1.4, wid_y - 2 * wall - 1.2, 5.2]);
    translate([70, wall + 0.6, wall]) cube([1.4, wid_y - 2 * wall - 1.2, 5.2]);

    // 4x M2 PCB/lid corner bosses (clear of 502540 battery)
    for (px = [24, 86], py = [wall + 3.2, wid_y - wall - 3.2]) {
        translate([px, py, wall])
            difference() {
                cylinder(h = 7.2, d = 5.0);
                translate([0, 0, 1.5]) cylinder(h = 6.5, d = 2.4);
            }
    }
}

module top_lid() {
    difference() {
        union() {
            slim_capsule(len_x, wid_y, 3.5, corner);
            // Snap/alignment skirt
            translate([wall + 0.3, wall + 0.3, -1.8])
                slim_capsule(len_x - 2 * (wall + 0.3), wid_y - 2 * (wall + 0.3), 2.0, corner - 1.8);
        }

        // Hollow skirt interior
        translate([wall + 1.8, wall + 1.8, -2.5])
            slim_capsule(len_x - 2 * (wall + 1.8), wid_y - 2 * (wall + 1.8), 3.6, corner - 2.4);

        // Multi-function / Power button (center-rear)
        translate([60, wid_y / 2, -2])
            cylinder(h = 7, d = btn_dia);

        // Status RGB LED light pipe
        translate([49, wid_y / 2, -2])
            cylinder(h = 7, d = led_dia);

        // Piezo "Find Me" buzzer sound slots
        for (dy = [-3, 0, 3]) {
            translate([74, wid_y / 2 + dy, -2])
                cylinder(h = 7, d = 1.6);
        }

        // Recessed brand mark
        translate([28, wid_y / 2, 2.9])
            linear_extrude(1.0)
                text("OpenDMXcat", size = 4.4, halign = "center", valign = "center", font = "Liberation Sans:style=Bold");

        // 4x M2 countersunk lid screw holes
        for (px = [24, 86], py = [wall + 3.2, wid_y - wall - 3.2]) {
            translate([px, py, -2.5]) cylinder(h = 7, d = 2.3);
            translate([px, py, 1.9]) cylinder(h = 1.8, d1 = 2.3, d2 = 4.4);
        }
    }
}

if (part == "bottom") {
    bottom_shell();
} else if (part == "top") {
    top_lid();
} else {
    bottom_shell();
    translate([0, wid_y + 10, 0]) top_lid();
}
