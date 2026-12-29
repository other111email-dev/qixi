// An AI-Thinker ESP32-CAM takes pictures of three kinds, with its PSRAM, while four PWM pins run (Q0160).
#include <Arduino.h>
#include "esp_camera.h"

const int MOTOR[4] = {14, 15, 13, 12};

bool camera(pixformat_t format, framesize_t size) {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  // The pins of the core's camera_pins.h, CAMERA_MODEL_AI_THINKER.
  c.pin_d0 = 5; c.pin_d1 = 18; c.pin_d2 = 19; c.pin_d3 = 21; c.pin_d4 = 36; c.pin_d5 = 39; c.pin_d6 = 34; c.pin_d7 = 35;
  c.pin_xclk = 0; c.pin_pclk = 22; c.pin_vsync = 25; c.pin_href = 23; c.pin_sccb_sda = 26; c.pin_sccb_scl = 27; c.pin_pwdn = 32; c.pin_reset = -1;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = format;
  c.frame_size = size;
  c.jpeg_quality = 12;
  c.fb_count = 1;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  esp_err_t e = esp_camera_init(&c);
  if (e != ESP_OK) Serial.printf("camera error 0x%x\n", e);
  return e == ESP_OK;
}

void look(const char* what) {
  camera_fb_t* f = esp_camera_fb_get();
  if (!f) { Serial.printf("%s: no picture\n", what); return; }
  unsigned sum = 0;
  for (size_t i = 0; i < f->len; i++) sum += f->buf[i];
  Serial.printf("%s: %ux%u, %u bytes, sum %u\n", what, f->width, f->height, f->len, sum);
  esp_camera_fb_return(f);
}

void setup() {
  Serial.begin(115200);
  Serial.printf("psram %u\n", (unsigned)ESP.getPsramSize());
  for (int i = 0; i < 4; i++) { ledcAttach(MOTOR[i], 20000, 8); ledcWrite(MOTOR[i], 64 * i + 32); }
  if (camera(PIXFORMAT_JPEG, FRAMESIZE_QVGA)) look("small");
  esp_camera_deinit();
  if (camera(PIXFORMAT_JPEG, FRAMESIZE_SVGA)) look("big");
  esp_camera_deinit();
  if (camera(PIXFORMAT_RGB565, FRAMESIZE_QQVGA)) look("raw");
  Serial.println("done");
}

void loop() { delay(100); }
