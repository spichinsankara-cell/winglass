//! Procedural cursor generator. Renders vector shapes with signed-distance
//! fields (anti-aliased) and writes classic 32-bit `.cur` files, which
//! `shell::apply_cursor_files` then installs with SetSystemCursor.
//! Nothing is persisted: Windows reverts them on SPI_SETCURSORS / log-off.

use std::{fs, path::Path};

type V = (f32, f32);

fn parse_hex(c: &str) -> [u8; 3] {
    let h = c.trim().trim_start_matches('#');
    if h.len() == 6 {
        if let Ok(v) = u32::from_str_radix(h, 16) {
            return [(v >> 16) as u8, (v >> 8) as u8, v as u8];
        }
    }
    [10, 132, 255]
}

fn sd_poly(p: V, v: &[V]) -> f32 {
    let n = v.len();
    let mut d = (p.0 - v[0].0).powi(2) + (p.1 - v[0].1).powi(2);
    let mut s = 1.0f32;
    let mut j = n - 1;
    for i in 0..n {
        let e = (v[j].0 - v[i].0, v[j].1 - v[i].1);
        let w = (p.0 - v[i].0, p.1 - v[i].1);
        let t = ((w.0 * e.0 + w.1 * e.1) / (e.0 * e.0 + e.1 * e.1)).clamp(0.0, 1.0);
        let b = (w.0 - e.0 * t, w.1 - e.1 * t);
        d = d.min(b.0 * b.0 + b.1 * b.1);
        let c1 = p.1 >= v[i].1;
        let c2 = p.1 < v[j].1;
        let c3 = e.0 * w.1 > e.1 * w.0;
        if (c1 && c2 && c3) || (!c1 && !c2 && !c3) {
            s = -s;
        }
        j = i;
    }
    s * d.sqrt()
}

fn sd_rbox(p: V, c: V, h: V, r: f32) -> f32 {
    let q = ((p.0 - c.0).abs() - h.0 + r, (p.1 - c.1).abs() - h.1 + r);
    let outside = (q.0.max(0.0).powi(2) + q.1.max(0.0).powi(2)).sqrt();
    outside + q.0.max(q.1).min(0.0) - r
}

#[derive(Clone, Copy, PartialEq)]
enum Shape {
    Arrow,
    Dot,
    IBeam,
    Cross,
    Ring,
    Hand,
}

fn dist(shape: Shape, p: V) -> f32 {
    match shape {
        Shape::Arrow => sd_poly(
            p,
            &[
                (4.0, 2.0),
                (4.0, 24.5),
                (9.8, 19.3),
                (13.6, 28.2),
                (17.6, 26.4),
                (13.8, 17.8),
                (21.8, 17.8),
            ],
        ),
        Shape::Dot => ((p.0 - 16.0).powi(2) + (p.1 - 16.0).powi(2)).sqrt() - 5.5,
        Shape::IBeam => sd_rbox(p, (16.0, 16.0), (1.1, 10.0), 0.5)
            .min(sd_rbox(p, (16.0, 6.4), (4.0, 1.1), 0.5))
            .min(sd_rbox(p, (16.0, 25.6), (4.0, 1.1), 0.5)),
        Shape::Cross => sd_rbox(p, (16.0, 16.0), (10.0, 1.0), 0.4).min(sd_rbox(
            p,
            (16.0, 16.0),
            (1.0, 10.0),
            0.4,
        )),
        Shape::Ring => (((p.0 - 16.0).powi(2) + (p.1 - 16.0).powi(2)).sqrt() - 9.0).abs() - 2.0,
        Shape::Hand => sd_rbox(p, (16.0, 21.5), (8.5, 6.5), 3.0)
            .min(sd_rbox(p, (12.5, 11.0), (2.3, 9.0), 2.3))
            .min(sd_rbox(p, (17.0, 16.0), (2.0, 4.0), 2.0))
            .min(sd_rbox(p, (21.0, 17.0), (2.0, 4.0), 2.0)),
    }
}

fn hotspot(shape: Shape) -> V {
    match shape {
        Shape::Arrow => (4.0, 2.0),
        Shape::Hand => (12.5, 2.2),
        _ => (16.0, 16.0),
    }
}

struct Look {
    fill: Option<[u8; 3]>,
    outline: [u8; 3],
    stroke_only: bool,
}

fn look(style: &str, accent: [u8; 3]) -> Look {
    match style {
        "dark" => Look {
            fill: Some([20, 20, 22]),
            outline: [250, 250, 250],
            stroke_only: false,
        },
        "accent" => Look {
            fill: Some(accent),
            outline: [255, 255, 255],
            stroke_only: false,
        },
        "outline" => Look {
            fill: None,
            outline: accent,
            stroke_only: true,
        },
        "dot" => Look {
            fill: Some(accent),
            outline: [255, 255, 255],
            stroke_only: false,
        },
        _ => Look {
            fill: Some([252, 252, 252]),
            outline: [18, 18, 20],
            stroke_only: false,
        },
    }
}

fn render(shape: Shape, lk: &Look, size: u32) -> (Vec<u8>, V) {
    let n = size as usize;
    let k = size as f32 / 32.0;
    let mut px = vec![0u8; n * n * 4]; // BGRA, top-down
    let ow = 1.35f32; // outline width in 32-space
    for y in 0..n {
        for x in 0..n {
            let p = ((x as f32 + 0.5) / k, (y as f32 + 0.5) / k);
            let d = dist(shape, p);
            let (mut r, mut g, mut b, mut a) = (0f32, 0f32, 0f32, 0f32);
            let mut over = |col: [u8; 3], cov: f32| {
                if cov <= 0.0 {
                    return;
                }
                let na = cov + a * (1.0 - cov);
                if na > 0.0 {
                    r = (col[0] as f32 * cov + r * a * (1.0 - cov)) / na;
                    g = (col[1] as f32 * cov + g * a * (1.0 - cov)) / na;
                    b = (col[2] as f32 * cov + b * a * (1.0 - cov)) / na;
                }
                a = na;
            };
            if lk.stroke_only {
                // thin accent stroke centered on the edge, soft halo behind it
                let halo = (0.5 - (d.abs() - 1.1) * k * 0.5).clamp(0.0, 1.0) * 0.35;
                over([0, 0, 0], halo);
                over(lk.outline, (0.5 - (d.abs() - 0.55) * k).clamp(0.0, 1.0));
            } else {
                over(lk.outline, (0.5 - (d - ow) * k).clamp(0.0, 1.0));
                if let Some(f) = lk.fill {
                    over(f, (0.5 - d * k).clamp(0.0, 1.0));
                }
            }
            let i = (y * n + x) * 4;
            px[i] = b.round() as u8;
            px[i + 1] = g.round() as u8;
            px[i + 2] = r.round() as u8;
            px[i + 3] = (a * 255.0).round() as u8;
        }
    }
    let h = hotspot(shape);
    (px, (h.0 * k, h.1 * k))
}

fn write_cur(path: &Path, size: u32, bgra_topdown: &[u8], hot: V) -> std::io::Result<()> {
    let n = size as usize;
    let mask_row = ((n + 31) / 32) * 4;
    let mask_len = mask_row * n;
    let pix_len = n * n * 4;
    let img_size = 40 + pix_len + mask_len;
    let mut out: Vec<u8> = Vec::with_capacity(22 + img_size);
    out.extend_from_slice(&[0, 0, 2, 0, 1, 0]); // ICONDIR: cursor, 1 image
    out.push(if size >= 256 { 0 } else { size as u8 });
    out.push(if size >= 256 { 0 } else { size as u8 });
    out.extend_from_slice(&[0, 0]);
    out.extend_from_slice(&(hot.0.round() as u16).to_le_bytes());
    out.extend_from_slice(&(hot.1.round() as u16).to_le_bytes());
    out.extend_from_slice(&(img_size as u32).to_le_bytes());
    out.extend_from_slice(&22u32.to_le_bytes());
    // BITMAPINFOHEADER (height is doubled: XOR bitmap + AND mask)
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(size as i32).to_le_bytes());
    out.extend_from_slice(&((size * 2) as i32).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&[0u8; 24]);
    for y in (0..n).rev() {
        out.extend_from_slice(&bgra_topdown[y * n * 4..(y + 1) * n * 4]);
    }
    out.extend(std::iter::repeat(0u8).take(mask_len));
    fs::write(path, out)
}

/// Generate the full cursor set for a style into `dir`.
pub fn generate(dir: &Path, style: &str, size: u32, accent: &str) -> bool {
    let size = size.clamp(16, 128);
    let lk = look(style, parse_hex(accent));
    let arrow_shape = if style == "dot" {
        Shape::Dot
    } else {
        Shape::Arrow
    };
    let set: [(&str, Shape); 6] = [
        ("arrow", arrow_shape),
        ("ibeam", Shape::IBeam),
        ("cross", Shape::Cross),
        ("wait", Shape::Ring),
        ("appstarting", Shape::Ring),
        ("hand", Shape::Hand),
    ];
    let _ = fs::create_dir_all(dir);
    let mut ok = true;
    for (name, shape) in set {
        // The I-beam and crosshair must stay readable on any background.
        let l = if matches!(shape, Shape::IBeam | Shape::Cross) && style != "outline" {
            Look {
                fill: Some([252, 252, 252]),
                outline: [18, 18, 20],
                stroke_only: false,
            }
        } else {
            Look {
                fill: lk.fill,
                outline: lk.outline,
                stroke_only: lk.stroke_only,
            }
        };
        let (px, hot) = render(shape, &l, size);
        ok &= write_cur(&dir.join(format!("{name}.cur")), size, &px, hot).is_ok();
    }
    ok
}
