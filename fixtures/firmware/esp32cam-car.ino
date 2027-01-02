// A small car driven from a phone: an AI-Thinker ESP32-CAM and a DRV8833 with two DC motors (Q0160).
// It makes a web page with the camera's picture and five buttons. The same commands work over Serial at 115200:
// f forward, b back, l left, r right, s stop. No command for half a second: the motors stop.
#include <WiFi.h>
#include <WebServer.h>
#include "esp_camera.h"
#include "esp_timer.h"

// Fill in your own network. The car starts without it too, and is then driven over Serial only.
const char* NETWORK = "YOUR-NETWORK";
const char* PASSWORD = "YOUR-PASSWORD";

// The motor driver's inputs. IO12 has to be low while the board starts, which the DRV8833's inputs see to.
const int AIN1 = 14;
const int AIN2 = 15;
const int BIN1 = 13;
const int BIN2 = 12;
// The driver's nSLEEP isn't here: it is wired to 3V3 (docs/esp32-cam-first-steps.md). Unwired, the driver sleeps and no motor
// turns. If yours goes to a pin instead, set that pin high in setup(): pinMode(2, OUTPUT); digitalWrite(2, HIGH); for IO2.
// 1 kHz: Qixi's run follows every PWM edge. Four pins at 1 kHz took 0.34 s for a second of the program, at 20 kHz 1.98 s
// (one laptop, 2026-12-28, resistors in place of the motors). A real motor may whine at 1 kHz: then try 20000 on the car.
const int PWM_HZ = 1000;
const int FAST = 200, TURN = 150;  // of 255
const uint64_t STOP_AFTER_US = 500000;

WebServer server(80);
esp_timer_handle_t stopTimer;
bool online = false;

void motors(int a1, int a2, int b1, int b2) {
  ledcWrite(AIN1, a1);
  ledcWrite(AIN2, a2);
  ledcWrite(BIN1, b1);
  ledcWrite(BIN2, b2);
}

// On a timer of its own, so that a slow picture over Wi-Fi can't keep the car driving.
void stopByItself(void*) {
  motors(0, 0, 0, 0);
  Serial.println("stopped by itself");
}

// Every command comes through here, from the page and from Serial.
bool drive(char command) {
  if (!strchr("fblrs", command) || !command) return false;
  esp_timer_stop(stopTimer);
  if (command == 'f') motors(FAST, 0, FAST, 0);
  if (command == 'b') motors(0, FAST, 0, FAST);
  if (command == 'l') motors(0, TURN, TURN, 0);
  if (command == 'r') motors(TURN, 0, 0, TURN);
  if (command == 's') motors(0, 0, 0, 0);
  else esp_timer_start_once(stopTimer, STOP_AFTER_US);
  Serial.printf("drive %c\n", command);
  return true;
}

const char PAGE[] = R"html(<!doctype html><meta name="viewport" content="width=device-width,user-scalable=no"><title>Car</title>
<style>body{margin:0;background:#222;text-align:center;font:20px sans-serif;user-select:none;-webkit-user-select:none}
img{width:100%;max-width:640px;min-height:120px}div{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:8px;max-width:624px;margin:auto}
button{font:inherit;padding:22px 0;border:0;border-radius:12px;touch-action:none}</style>
<img id="p" alt="No picture"><div><i></i><button id="f">Forward</button><i></i><button id="l">Left</button><button id="s">Stop</button><button id="r">Right</button><i></i><button id="b">Back</button><i></i></div>
<script>let held;const go=d=>fetch('/go?d='+d).catch(()=>{}),stop=()=>{if(held){clearInterval(held);held=0;go('s')}};
for(const b of document.querySelectorAll('button')){b.onpointerdown=()=>{stop();go(b.id);if(b.id!='s')held=setInterval(go,200,b.id)};b.onpointerup=b.onpointercancel=b.onpointerleave=stop;b.oncontextmenu=e=>e.preventDefault()}
document.onvisibilitychange=stop;const p=document.getElementById('p'),next=()=>{p.src='/picture?'+Date.now()};p.onload=()=>setTimeout(next,50);p.onerror=()=>setTimeout(next,1000);next()</script>)html";

void sendPicture() {
  camera_fb_t* picture = esp_camera_fb_get();
  if (!picture) return server.send(503, "text/plain", "no picture");
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "image/jpeg", (const char*)picture->buf, picture->len);
  esp_camera_fb_return(picture);
}

void startCamera() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  // The board's own camera pins, as in Espressif's camera_pins.h for the AI Thinker board.
  c.pin_d0 = 5; c.pin_d1 = 18; c.pin_d2 = 19; c.pin_d3 = 21; c.pin_d4 = 36; c.pin_d5 = 39; c.pin_d6 = 34; c.pin_d7 = 35;
  c.pin_xclk = 0; c.pin_pclk = 22; c.pin_vsync = 25; c.pin_href = 23;
  c.pin_sccb_sda = 26; c.pin_sccb_scl = 27; c.pin_pwdn = 32; c.pin_reset = -1;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size = FRAMESIZE_QVGA;  // 320 x 240
  c.jpeg_quality = 12;
  // One buffer: each picture is as old as the one before it was sent. With two and CAMERA_GRAB_LATEST it is fresher, but
  // the camera never rests, and a second of a run in Qixi took 1.15 s in place of 0.39 s (same laptop, both busy).
  c.fb_count = 1;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  esp_err_t error = esp_camera_init(&c);
  if (error != ESP_OK) return (void)Serial.printf("no camera: 0x%x\n", error);
  camera_fb_t* picture = esp_camera_fb_get();
  Serial.printf("camera: %u bytes\n", picture ? (unsigned)picture->len : 0);
  if (picture) esp_camera_fb_return(picture);
}

void setup() {
  // The motors first, and off.
  ledcAttach(AIN1, PWM_HZ, 8);
  ledcAttach(AIN2, PWM_HZ, 8);
  ledcAttach(BIN1, PWM_HZ, 8);
  ledcAttach(BIN2, PWM_HZ, 8);
  motors(0, 0, 0, 0);
  esp_timer_create_args_t timer = {};
  timer.callback = stopByItself;
  timer.name = "stop";
  esp_timer_create(&timer, &stopTimer);
  Serial.begin(115200);
  startCamera();
  // Not waited for: loop() says when the network is there.
  WiFi.begin(NETWORK, PASSWORD);
  server.on("/", [] { server.send_P(200, "text/html", PAGE); });
  server.on("/picture", sendPicture);
  server.on("/go", [] { bool known = drive(server.arg("d")[0]); server.send(known ? 200 : 400, "text/plain", known ? "ok" : "unknown"); });
  Serial.println("ready");
}

void loop() {
  if (!online && WiFi.status() == WL_CONNECTED) {
    online = true;
    server.begin();
    Serial.printf("open http://%s on the phone\n", WiFi.localIP().toString().c_str());
  }
  if (online) server.handleClient();
  while (Serial.available()) drive(Serial.read());
  delay(2);
}
