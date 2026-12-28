// OpenDMXcat Pocket Enclosure (Parametric OpenSCAD)
// Print in PETG or ABS, 0.2 mm layer height, 25% gyroid infill, no supports needed
// Fits 65 x 34 mm PCB + 1000 mAh 603450 LiPo + Neutrik NC5FAH 5-pin XLR + USB-C + Flashlight LED

$fn = 48;

// Outer envelope dimensions (mm)
len_x   = 96;   // Total length including XLR bay
wid_y   = 42;   // Pocketable grip width
hgt_z   = 26;   // Height for PCB + LiPo + XLR barrel
wall    = 2.4;
corner  = 5.0;

// Component cutout dimensions (mm)
xlr_dia     = 20.5;   // Neutrik NC5FAH / D-series front cutout
usbc_w      = 9.6;
usbc_h      = 3.8;
torch_dia   = 5.4;    // 5 mm LED lens / light pipe
btn_dia     = 6.4;
led_dia     = 3.0;
sw_w        = 8.5;
sw_h        = 4.2;

// Render part selector: "both", "bottom", "top"
part = "both";

module rounded_box(x, y, z, r) {
    hull() {
        for (dx = [r, x - r], dy = [r, y - r]) {
            translate([dx, dy, 0]) cylinder(h = z, r = r);
        }
    }
}

module bottom_shell() {
    difference() {
        union() {
            rounded_box(len_x, wid_y, hgt_z - 4, corner);
            // Lanyard / carabiner loop on top (antenna) end
            translate([len_x - 2, wid_y / 2, 4])
                difference() {
                    cylinder(h = 6, r = 7);
                    translate([0, 0, -1]) cylinder(h = 8, r = 3.8);
                }
        }

        // Main internal cavity
        translate([wall, wall, wall])
            rounded_box(len_x - 2 * wall, wid_y - 2 * wall, hgt_z, corner - 1.5);

        // 5-pin XLR cutout at X = 0 end
        translate([-1, wid_y / 2, hgt_z / 2])
            rotate([0, 90, 0])
                cylinder(h = wall + 4, d = xlr_dia);

        // USB-C cutout on right side
        translate([len_x - 20, -1, 7.5])
            cube([usbc_w, wall + 3, usbc_h]);

        // 120 ohm termination slide switch on left side
        translate([34, wid_y - wall - 1, 9])
            cube([sw_w, wall + 3, sw_h]);

        // Flashlight LED aperture on top end (X = len_x)
        translate([len_x - wall - 1, wid_y / 2, 16])
            rotate([0, 90, 0])
                cylinder(h = wall + 4, d = torch_dia);
    }

    // PCB standoffs (4x M2.5 brass insert bosses)
    for (px = [24, 84], py = [wall + 4, wid_y - wall - 4]) {
        translate([px, py, wall])
            difference() {
                cylinder(h = 5.5, d = 6.2);
                translate([0, 0, 1]) cylinder(h = 5, d = 3.2);
            }
    }
}

module top_lid() {
    difference() {
        union() {
            rounded_box(len_x, wid_y, 4.0, corner);
            // Alignment lip
            translate([wall + 0.3, wall + 0.3, -2.0])
                rounded_box(len_x - 2 * (wall + 0.3), wid_y - 2 * (wall + 0.3), 2.2, corner - 1.8);
        }

        // Hollow lip interior
        translate([wall + 2.0, wall + 2.0, -3.0])
            rounded_box(len_x - 2 * (wall + 2.0), wid_y - 2 * (wall + 2.0), 4.2, corner - 2.5);

        // Multi-function tactile button aperture
        translate([58, wid_y / 2, -2])
            cylinder(h = 8, d = btn_dia);

        // Status NeoPixel light-pipe hole
        translate([46, wid_y / 2, -2])
            cylinder(h = 8, d = led_dia);

        // Recessed brand label
        translate([28, wid_y / 2, 3.3])
            linear_extrude(1.2)
                text("OpenDMXcat", size = 5.2, halign = "center", valign = "center", font = "Liberation Sans:style=Bold");

        // 4x M2.5 countersunk lid screw holes
        for (px = [24, 84], py = [wall + 4, wid_y - wall - 4]) {
            translate([px, py, -3]) cylinder(h = 8, d = 2.8);
            translate([px, py, 2.2]) cylinder(h = 2.2, d1 = 2.8, d2 = 5.2);
        }
    }
}

if (part == "bottom") {
    bottom_shell();
} else if (part == "top") {
    top_lid();
} else {
    bottom_shell();
    translate([0, wid_y + 12, 0]) top_lid();
}
