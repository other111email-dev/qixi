//! The classic ESP32 for a Qixi live run (Q0114): esp32sim with a board whose pins are the live run's circuit.
//!
//! The chip asks its board for its inputs at every register access and after every scheduling round. The board then sees
//! how each pin is set up, makes the edges of PWM pins itself (esp32sim gives only frequency and duty), and calls
//! `host_sync` whenever the circuit has to catch up: the host brings it to that cycle with the pins as they were, takes
//! the pins as they are now from `Wire`, and leaves the levels and voltages it finds there. It must not call back in.
//!
//! When that happens depends only on the chip's own state, never on where a call of `x_run` ends, so a stretch run again
//! from a copy of this module's memory is the same to the bit.
use esp32::board::aithinker::{AiThinkerCam, PIN_VSYNC, PIN_XCLK};
use esp_periph::i2c::I2cDevice;
use esp_soc::{board::{BoardEdge, BoardModel, VirtualCycle}, picture::{Jpeg, Picture}, SocBus, Stop};
use std::{cell::RefCell, rc::Rc};

#[link(wasm_import_module = "env")]
extern "C" {
    fn host_log(p: *const u8, n: usize);
    /// The circuit is to come to `cycle`; what the pins do is in `Wire`.
    fn host_sync(cycle: f64);
    fn host_serial(port: u32, byte: u32, cycle: f64);
    /// Something the circuit has no part in: 1 an RMT pulse train on `pin`, 2 the chip starts again, 3 the DAC on `pin`,
    /// 4 a PWM so fast that its edges alone keep the run busy.
    fn host_note(what: u32, pin: u32);
    /// The camera's picture for the frame that starts at `cycle`: a JPEG of exactly this size, or RGBA. `have` is the number of
    /// the picture that is here, 0 for none of this size. 0: that one stays; else an `x_alloc` with the length of what
    /// follows, the picture's number, and the bytes. This one may call `x_alloc`.
    fn host_picture(cycle: f64, w: u32, h: u32, jpeg: u32, have: u32) -> *mut u8;
}
fn log(s: &str) { unsafe { host_log(s.as_ptr(), s.len()) } }

const HZ: f64 = 240e6;
/// Longest the circuit is left behind the chip, and while something in it moves that an input may see: 256 and 10 µs, as for the Uno.
const LONGEST: f64 = 61440.0;
const WATCH: f64 = 2400.0;
/// A program that works its registers while the circuit moves sees it at most this old (1 µs).
const READ: f64 = 240.0;

/// What board and host say to each other: bit n of a pair of words is GPIO n. Read by live-esp32.ts at these offsets.
#[repr(C)]
#[derive(Clone, Copy)]
struct Wire {
    /// From the chip: pins driven, to what, and their pulls.
    driven: [u32; 2], level: [u32; 2], up: [u32; 2], down: [u32; 2],
    /// From the host: levels at the pins that have a net, and whether the circuit still moves while a pin may be looking.
    input: [u32; 2], moves: u32, _pad: u32,
    volts: [f32; 40],
}
fn put(w: &mut [u32; 2], pin: u8, on: bool) {
    let (i, m) = (usize::from(pin / 32), 1 << (pin % 32));
    if on { w[i] |= m } else { w[i] &= !m }
}

#[derive(Clone, Copy)]
struct Pwm { hz: f64, duty: u32, start: f64, high: bool }
impl Pwm {
    fn next(&self) -> f64 { let period = HZ / self.hz; self.start + if self.high { period * self.duty as f64 / 65536.0 } else { period } }
}
struct Pin { n: u8, wired: bool, pad: u8, pwm: Option<Pwm>, /** The level given to the chip last. */ given: Option<bool>, volts: f32 }
struct State { wire: Wire, pins: Vec<Pin>, at: u64, last: f64, next: f64, edges: Vec<BoardEdge>, released: Vec<u8>, volts: Vec<(u8, f32)>, cam: bool }

/// The camera's own pads among the RTC's, on an ESP32-CAM: its power, its two-wire bus and its frame signal.
const CAMERA: [u8; 4] = [32, 26, 27, PIN_VSYNC];
const DRIVEN: u8 = 8;
const LEVEL: u8 = 16;
const DAC: u8 = 32;
/// An open drain: low it pulls, high it leaves the pin alone.
const OPEN: u8 = 64;
/// PWM faster than this is said: two edges a microsecond, each of which the circuit is brought to.
const FAST: f64 = 1e6;
/// Said when a PWM gets that fast, at its start or later.
fn say_fast(pin: u8, was: f64, hz: f64) { if hz > FAST && was <= FAST { unsafe { host_note(4, u32::from(pin)) }; } }
impl State {
    fn sync(&mut self, at: f64) {
        for p in &self.pins {
            if !p.wired { continue; }
            let high = p.pwm.map_or(p.pad & LEVEL != 0, |w| w.high);
            put(&mut self.wire.driven, p.n, p.pad & DRIVEN != 0 && !(high && p.pad & OPEN != 0));
            put(&mut self.wire.level, p.n, high);
            put(&mut self.wire.up, p.n, p.pad & 1 != 0);
            put(&mut self.wire.down, p.n, p.pad & 2 != 0);
        }
        // The host writes `input`, `moves` and `volts` behind the compiler's back.
        std::hint::black_box(&mut self.wire);
        unsafe { host_sync(at) };
        std::hint::black_box(&mut self.wire);
        self.last = at;
        self.next = at + if self.wire.moves != 0 { WATCH } else { LONGEST };
        for p in &mut self.pins {
            if !p.wired { continue; }
            let level = self.wire.input[usize::from(p.n / 32)] >> (p.n % 32) & 1 != 0;
            if p.given != Some(level) { p.given = Some(level); self.edges.push(BoardEdge { cycle: at as u64, pin: p.n, level }); }
            let v = self.wire.volts[usize::from(p.n)];
            if v != p.volts { p.volts = v; self.volts.push((p.n, v)); }
        }
    }
    fn advance(&mut self, cycle: u64, clock: &dyn Fn(u8) -> Option<(f64, u32)>, pad: &dyn Fn(u8) -> u8) {
        // The clock stands still within a round, and every round ends here: the same cycle again is a register access.
        let access = cycle == self.at;
        self.at = cycle;
        let now = cycle as f64;
        // PWM edges since then, in their order, each at its own moment.
        loop {
            let mut first: Option<(usize, f64)> = None;
            for (i, p) in self.pins.iter().enumerate() {
                if let Some(w) = p.pwm { let t = w.next(); if t <= now && first.is_none_or(|f| t < f.1) { first = Some((i, t)); } }
            }
            let Some((i, t)) = first else { break };
            let p = &mut self.pins[i];
            let mut w = p.pwm.unwrap();
            let was = w.high;
            if w.high && w.duty < 65535 { w.high = false; p.pwm = Some(w); }
            else {
                // A new frequency or duty counts from the next period on, as in the chip.
                w.start = if w.high { w.start + HZ / w.hz } else { t };
                p.pwm = clock(p.n).filter(|c| c.0 > 0.0).map(|(hz, duty)| { say_fast(p.n, w.hz, hz); Pwm { hz, duty, start: w.start, high: duty > 0 } });
            }
            if p.pwm.map_or(p.pad & LEVEL != 0, |w| w.high) != was { self.sync(t); }
        }
        let mut changed = false;
        for p in &mut self.pins {
            let is = pad(p.n);
            if is & DRIVEN != 0 && p.wired && p.pwm.is_none() {
                // GPIO 0 of an ESP32-CAM is the camera's clock (20 MHz): its edges are no business of the circuit's.
                if let Some((hz, duty)) = clock(p.n) { if hz > 0.0 && !(self.cam && p.n == PIN_XCLK && hz > FAST) { p.pwm = Some(Pwm { hz, duty, start: now, high: duty > 0 }); changed = true; say_fast(p.n, 0.0, hz); } }
            }
            if is == p.pad { continue; }
            if is & DAC != 0 && p.pad & DAC == 0 { unsafe { host_note(3, u32::from(p.n)) }; }
            if is & DRIVEN == 0 { p.pwm = None; }
            p.pad = is;
            if p.wired { changed = true; continue; }
            // Nothing outside is on it, only its own pull, which esp32sim doesn't follow on these pads.
            let level = if is & DRIVEN != 0 && is & (OPEN | LEVEL) != OPEN | LEVEL { None } else if is & 1 != 0 { Some(true) } else if is & 2 != 0 { Some(false) } else { None };
            if level == p.given { continue; }
            p.given = level;
            match level { Some(level) => self.edges.push(BoardEdge { cycle, pin: p.n, level }), None => self.released.push(p.n) }
        }
        if changed || now >= self.next || (access && self.wire.moves != 0 && now >= self.last + READ) { self.sync(now); }
    }
}

/// The ESP32-CAM's camera: esp32sim's OV2640 on the AI-Thinker board's pins, whose pictures come from the host, one a frame.
#[derive(Default)]
struct Cam { board: AiThinkerCam, frames: u64, now: u64, /** For which frame and which settings of the sensor the host was asked last, and what it gave. */ asked: Option<(u64, u32, u32, u8)>, have: u32 }
impl Cam {
    fn ask(&mut self) {
        let c = self.board.config();
        let jpeg = c.image_mode & !0x02 == 0x10;
        if !c.streaming || c.width == 0 || c.height == 0 || !(jpeg || c.image_mode == 0 || c.image_mode == 8) { return; }
        let is = (self.frames, c.width, c.height, c.image_mode);
        if self.asked == Some(is) { return; }
        if self.asked.is_none_or(|a| (a.1, a.2, a.3) != (is.1, is.2, is.3)) { self.have = 0; }
        self.asked = Some(is);
        unsafe {
            let p = host_picture(self.now as f64, c.width, c.height, u32::from(jpeg), self.have);
            if p.is_null() { return; }
            let word = |i: usize| u32::from_le_bytes([*p.add(i), *p.add(i + 1), *p.add(i + 2), *p.add(i + 3)]);
            let (n, id) = (word(0) as usize, word(4));
            let d = std::slice::from_raw_parts(p.add(8), n);
            let ok = if jpeg { Jpeg::parse(d.to_vec()).and_then(|j| self.board.set_camera_jpeg(j)).map_err(|e| e.to_string()) }
                else { Picture::from_rgba(c.width, c.height, d).ok_or("not a picture of this size").and_then(|q| self.board.set_camera_picture(q)).map_err(String::from) };
            match ok { Ok(()) => self.have = id, Err(e) => log(&format!("camera: {e}")) }
            x_free(p, n + 8);
        }
    }
}

struct Board(Rc<RefCell<State>>, Option<Cam>);
impl BoardModel for Board {
    fn name(&self) -> &'static str { "qixi" }
    fn uses_uart_pins(&self) -> bool { true }
    fn uart_tx(&mut self, cycle: VirtualCycle, route: esp_soc::uart::UartRoute, byte: u8) { unsafe { host_serial(route.port as u32, u32::from(byte), cycle as f64) } }
    fn rmt_frame(&mut self, pin: u8, _bits: &[bool]) { unsafe { host_note(1, u32::from(pin)) } }
    fn next_deadline(&self) -> Option<VirtualCycle> {
        let s = self.0.borrow();
        let at = s.pins.iter().filter_map(|p| p.pwm.map(|w| w.next())).fold(s.next, f64::min).ceil() as u64;
        Some(self.1.as_ref().and_then(|c| c.board.next_deadline()).map_or(at, |c| at.min(c)))
    }
    fn advance_inputs_with_pads(&mut self, cycle: VirtualCycle, clock: &dyn Fn(u8) -> Option<(f64, u32)>, pad: &dyn Fn(u8) -> u8) {
        self.0.borrow_mut().advance(cycle, clock, pad);
        if let Some(c) = &mut self.1 {
            c.now = cycle;
            c.board.advance_inputs_with_clock(cycle, clock);
            for e in c.board.take_edges() { if e.pin == PIN_VSYNC && !e.level { c.frames += 1; } self.0.borrow_mut().edges.push(e); }
        }
    }
    fn take_edges(&mut self) -> Vec<BoardEdge> { std::mem::take(&mut self.0.borrow_mut().edges) }
    fn i2c_devices(&mut self) -> Vec<(u8, u8, Box<dyn I2cDevice>)> { self.1.as_mut().map_or(Vec::new(), |c| c.board.i2c_devices()) }
    fn gpio_output_at(&mut self, cycle: VirtualCycle, changes: &[(u8, bool)], enabled: u64, output: u64) { if let Some(c) = &mut self.1 { c.board.gpio_output_at(cycle, changes, enabled, output); } }
    fn camera_dvp_pins(&self) -> Option<[u8; 11]> { self.1.as_ref()?.board.camera_dvp_pins() }
    fn camera_frame_start(&mut self, claim: bool) -> Option<VirtualCycle> { self.1.as_mut()?.board.camera_frame_start(claim) }
    fn invalidate_camera_frame_start(&mut self) { if let Some(c) = &mut self.1 { c.board.invalidate_camera_frame_start(); } }
    fn camera_frame_with_clock(&mut self, clock: &dyn Fn(u8) -> Option<(f64, u32)>) -> Option<(u32, u32, std::sync::Arc<Vec<u8>>)> { let c = self.1.as_mut()?; c.ask(); c.board.camera_frame_with_clock(clock) }
    fn camera_frame_is_jpeg(&self) -> bool { self.1.as_ref().is_some_and(|c| c.board.camera_frame_is_jpeg()) }
    fn released_inputs(&mut self) -> Vec<u8> { std::mem::take(&mut self.0.borrow_mut().released) }
    fn take_volts(&mut self) -> Vec<(u8, f32)> { std::mem::take(&mut self.0.borrow_mut().volts) }
    fn guest_reset(&mut self, _cycle: VirtualCycle, _cause: u32) {
        let mut s = self.0.borrow_mut();
        for p in &mut s.pins { p.pad = 0; p.pwm = None; p.given = None; p.volts = f32::NAN; }
        s.next = 0.0;
        unsafe { host_note(2, 0) };
    }
}

pub struct Chip { m: esp32::Machine, s: Rc<RefCell<State>> }
macro_rules! at { ($e:expr) => { unsafe { &mut *$e } } }

#[no_mangle] pub extern "C" fn x_alloc(n: usize) -> *mut u8 { Box::into_raw(vec![0u8; n.max(1)].into_boxed_slice()).cast() }
/// # Safety
/// `p` and `n` are of an `x_alloc`.
#[no_mangle] pub unsafe extern "C" fn x_free(p: *mut u8, n: usize) { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n.max(1)))); }
/// `lo`, `hi`: the GPIOs that have a net. `cam`: not 0 for an AI-Thinker ESP32-CAM, with its camera and its 4 MB of PSRAM.
#[no_mangle] pub extern "C" fn x_new(flash: usize, lo: u32, hi: u32, cam: u32) -> *mut Chip {
    let cam = cam != 0;
    std::panic::set_hook(Box::new(|i| log(&format!("{i}"))));
    let wired = u64::from(hi) << 32 | u64::from(lo);
    // The RTC pads too: their pulls are followed here.
    let own = wired | [0u8, 2, 4, 12, 13, 14, 15, 25, 26, 27, 32, 33].iter().filter(|p| !(cam && CAMERA.contains(p))).fold(0u64, |m, p| m | 1 << p);
    let pins = (0..40u8).filter(|p| own >> p & 1 != 0).map(|n| Pin { n, wired: wired >> n & 1 != 0, pad: 0, pwm: None, given: None, volts: f32::NAN }).collect();
    let wire = Wire { driven: [0; 2], level: [0; 2], up: [0; 2], down: [0; 2], input: [0; 2], moves: 0, _pad: 0, volts: [0.0; 40] };
    let s = Rc::new(RefCell::new(State { wire, pins, at: u64::MAX, last: 0.0, next: 0.0, edges: Vec::new(), released: Vec::new(), volts: Vec::new(), cam }));
    // A made-up MAC address, from the range anybody may use (its second digit).
    let mut m = esp32::machine([0x02, 0, 0, 0, 0, 1], flash);
    m.bus.board = Box::new(Board(s.clone(), cam.then(Cam::default)));
    m.bus.set_flash_size(flash);
    let _ = m.bus.set_psram_size(if cam { 4 << 20 } else { 0 });
    m.rt.enabled = false;
    m.console.capture = false;
    m.console.mask = 0;
    // Its compiler stays off: on this chip it gains next to nothing (Q0114), and what it makes is outside the memory a snapshot copies.
    for c in &mut m.cores { xtensa_lx7::Core::set_jit(c, false); }
    Box::into_raw(Box::new(Chip { m, s }))
}
/// The circuit's places and the chip's memory, for the host to look into: they stay where they are.
#[no_mangle] pub extern "C" fn x_wire(e: *mut Chip) -> *const u8 { std::ptr::addr_of!(at!(e).s.borrow().wire).cast() }
#[no_mangle] pub extern "C" fn x_dram(e: *mut Chip) -> *const u8 { at!(e).m.bus.dram.as_ptr() }
#[no_mangle] pub extern "C" fn x_dram_len(e: *mut Chip) -> usize { at!(e).m.bus.dram.len() }
/// `kind` as esp_soc::LoadKind has it: 0 the boot ROM, 5 the whole flash. 0 when it went well.
/// # Safety
/// `p` and `n` are of an `x_alloc`.
#[no_mangle] pub unsafe extern "C" fn x_load(e: *mut Chip, kind: u32, p: *const u8, n: usize) -> u32 {
    let d = std::slice::from_raw_parts(p, n);
    match esp_soc::LoadKind::try_from(kind).and_then(|k| at!(e).m.load_input(k, d)) { Ok(()) => 0, Err(x) => { log(&x); 1 } }
}
#[no_mangle] pub extern "C" fn x_boot(e: *mut Chip) { let m = &mut at!(e).m; m.bus.attach_board_devices(); m.boot_rom(); }
/// Runs whole scheduling rounds until the clock is at `until` or past it. 0: there; else why not.
#[no_mangle] pub extern "C" fn x_run(e: *mut Chip, until: f64) -> u32 {
    let m = &mut at!(e).m;
    let until = until.ceil() as u64;
    while m.bus.cycles() < until {
        match m.run(m.bus.cpu_cycles_for_bus(until - m.bus.cycles()).max(1)) {
            Stop::MaxInsns => {}
            Stop::SwReset => { m.reboot(); }
            Stop::Unimplemented(pc, raw) => { log(&format!("instruction {raw:#x} at {pc:#010x}")); return 2; }
            _ => return 3,
        }
    }
    0
}
#[no_mangle] pub extern "C" fn x_cycles(e: *mut Chip) -> f64 { at!(e).m.bus.cycles() as f64 }
/// Something outside changed: the circuit is looked at before anything else goes on.
#[no_mangle] pub extern "C" fn x_poke(e: *mut Chip) { at!(e).s.borrow_mut().next = 0.0; }
/// Bytes that arrive at the chip's serial port 0, as from a computer; they come in one after the other at its baud rate.
/// # Safety
/// `p` and `n` are of an `x_alloc`.
#[no_mangle] pub unsafe extern "C" fn x_serial_in(e: *mut Chip, p: *const u8, n: usize) { at!(e).m.bus.uart_input(0, std::slice::from_raw_parts(p, n)); }
/// How often the program has read this analog input.
#[no_mangle] pub extern "C" fn x_analog(e: *mut Chip, pin: u32) -> f64 { at!(e).m.bus.adc_observation(pin as u8).map_or(0.0, |o| o.generation as f64) }
