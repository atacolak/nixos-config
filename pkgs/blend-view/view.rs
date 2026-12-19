//! Browser-side camera rig, timeline and adaptive resolution. The JS bridge
//! submits the resulting pose and absolute clip time to Three's WebGL renderer.
use std::cell::RefCell;

#[derive(Default)]
struct View {
    target: [f64; 3],
    yaw: f64,
    pitch: f64,
    distance: f64,
    fov: f64,
    radius: f64,
    frame: f64,
    fps: f64,
    count: f64,
    playing: bool,
    rate: f64,
    scale: f64,
    slow: u8,
    fast: u8,
}
thread_local! { static VIEW: RefCell<View> = RefCell::default(); }
fn edit<R>(f: impl FnOnce(&mut View) -> R) -> R {
    VIEW.with_borrow_mut(f)
}

#[no_mangle]
pub extern "C" fn init(fps: f64, count: f64) {
    edit(|v| {
        *v = View {
            fps: fps.max(0.01),
            count: count.max(1.),
            rate: 1.,
            scale: 1.,
            ..View::default()
        }
    });
}
#[no_mangle]
pub extern "C" fn fit(x: f64, y: f64, z: f64, r: f64, aspect: f64) {
    edit(|v| {
        v.target = [x, y, z];
        v.yaw = 0.52;
        v.pitch = 0.32;
        v.fov = 40.;
        v.radius = r.max(1e-6);
        let half = (v.fov.to_radians() * 0.5).tan() * aspect.clamp(0.01, 1.);
        v.distance = 1.06 * v.radius / half.atan().sin();
    })
}
#[no_mangle]
pub extern "C" fn camera(x: f64, y: f64, z: f64, dx: f64, dy: f64, dz: f64, d: f64, fov: f64) {
    edit(|v| {
        v.target = [x + d * dx, y + d * dy, z + d * dz];
        v.yaw = (-dx).atan2(-dz);
        v.pitch = (-dy).clamp(-1., 1.).asin();
        v.distance = d.max(1e-6);
        v.fov = fov;
    })
}
#[no_mangle]
pub extern "C" fn drag(dx: f64, dy: f64, h: f64, pan: bool) {
    edit(|v| {
        if pan {
            let (s, c) = v.yaw.sin_cos();
            let (p, q) = v.pitch.sin_cos();
            let k = 2. * v.distance * (v.fov.to_radians() * 0.5).tan() / h.max(1.);
            v.target[0] -= k * (c * dx + s * p * dy);
            v.target[1] += k * q * dy;
            v.target[2] += k * (s * dx - c * p * dy);
        } else {
            v.yaw -= dx * 0.006;
            v.pitch = (v.pitch + dy * 0.006).clamp(-1.567, 1.567);
        }
    })
}
#[no_mangle]
pub extern "C" fn zoom(delta: f64) {
    edit(|v| {
        v.distance = (v.distance * (delta * 0.0013).clamp(-0.7, 0.7).exp())
            .clamp(v.radius * 0.00001, v.radius * 1000.);
    })
}
#[no_mangle]
pub extern "C" fn pose(i: usize) -> f64 {
    edit(|v| {
        let (s, c) = v.yaw.sin_cos();
        let (p, q) = v.pitch.sin_cos();
        match i {
            0..=2 => v.target[i] + v.distance * [s * q, p, c * q][i],
            3..=5 => v.target[i - 3],
            6 => v.fov,
            7 => (v.distance * 0.0002).max(1e-7),
            8 => v.distance + v.radius * 500.,
            _ => v.scale,
        }
    })
}
#[no_mangle]
pub extern "C" fn play(on: bool) {
    edit(|v| {
        if on && v.frame >= v.count - 1. {
            v.frame = 0.
        }
        v.playing = on && v.count > 1.;
    })
}
#[no_mangle]
pub extern "C" fn playing() -> bool {
    edit(|v| v.playing)
}
#[no_mangle]
pub extern "C" fn rate(speed: f64) {
    edit(|v| v.rate = speed.clamp(0.1, 4.))
}
#[no_mangle]
pub extern "C" fn seek(frame: f64) {
    edit(|v| {
        v.playing = false;
        v.frame = frame.clamp(0., v.count - 1.);
    })
}
#[no_mangle]
pub extern "C" fn tick(ms: f64, repeat: bool) -> f64 {
    edit(|v| {
        if v.playing {
            v.frame += ms * 0.001 * v.fps * v.rate;
            if v.frame >= v.count {
                if repeat {
                    v.frame %= v.count;
                } else {
                    v.frame = v.count - 1.;
                    v.playing = false;
                }
            }
        }
        v.frame.floor().min(v.count - 1.)
    })
}
// Require sustained load before reducing resolution, and a longer recovery
// window to avoid resizing the backbuffer on alternating frames.
#[no_mangle]
pub extern "C" fn budget(ms: f64) -> f64 {
    edit(|v| {
        if ms > 23. {
            v.slow += 1;
            v.fast = 0;
        } else if ms < 18.5 {
            v.fast += 1;
            v.slow = 0;
        } else {
            v.fast = 0;
            v.slow = 0;
        }
        if v.slow >= 8 {
            v.slow = 0;
            v.scale = (v.scale - 0.125).max(0.625);
        }
        if v.fast >= 90 {
            v.fast = 0;
            v.scale = (v.scale + 0.125).min(1.);
        }
        v.scale
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn end_and_loop() {
        init(24., 416.);
        play(true);
        assert_eq!(tick(13000., true), 312.);
        assert_eq!(tick(5000., true), 16.);
        seek(414.);
        play(true);
        assert_eq!(tick(150., false), 415.);
        assert!(!playing());
        play(true);
        assert_eq!(tick(0., false), 0.);
    }
    #[test]
    fn pose_roundtrip() {
        init(1., 1.);
        fit(0., 0., 0., 1., 1.);
        camera(1., 2., 3., 0., 0., -1., 3., 40.);
        assert_eq!([pose(0), pose(1), pose(2)], [1., 2., 3.]);
        assert_eq!(pose(5), 0.);
    }
    #[test]
    fn adaptive_floor() {
        init(1., 1.);
        for _ in 0..80 {
            budget(50.);
        }
        assert_eq!(pose(9), 0.625);
        for _ in 0..90 {
            budget(16.);
        }
        assert_eq!(pose(9), 0.75);
    }
}
