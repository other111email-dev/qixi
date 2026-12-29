// The knob turns the servo: pulses of 620 to 2420 µs, 50 times a second.
const int KNOB = 34;   // GPIO34, an input only
const int SERVO = 18;  // GPIO18

int pulse = 0;

void setup() {
  ledcAttach(SERVO, 50, 16);  // a period of 20,000 µs in 65,536 steps
}

void loop() {
  pulse = map(analogRead(KNOB), 0, 4095, 620, 2420);
  ledcWrite(SERVO, pulse * 65536L / 20000);
  delay(20);
}
