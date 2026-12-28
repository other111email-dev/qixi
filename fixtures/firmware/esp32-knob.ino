// The knob sets how bright the LED is.
const int KNOB = 34;  // GPIO34, an input only
const int LED = 4;    // GPIO4

int knob = 0;

void setup() {
  ledcAttach(LED, 5000, 12);  // 5 kHz, 12 bits: as many steps as the knob is read in
  Serial.begin(115200);
}

void loop() {
  knob = analogRead(KNOB);  // 0 to 4095
  ledcWrite(LED, knob);
  Serial.println(knob);
  delay(20);
}
