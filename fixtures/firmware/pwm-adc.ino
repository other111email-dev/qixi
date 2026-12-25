// PWM through an RC filter back into the ADC (batch 44 F, case 1): D9 → 10 kΩ → 100 nF → A0.
// Timer 1 without a prescaler gives phase-correct 8-bit PWM at 16 MHz / 510 = 31.4 kHz.
void setup() {
  Serial.begin(115200);
  TCCR1B = (TCCR1B & 0xF8) | 1;
  analogWrite(9, 64);
  delay(10);  // ten time constants of the filter
  Serial.print("A0=");
  Serial.println(analogRead(A0));
  Serial.print("A0=");
  Serial.println(analogRead(A0));
}
void loop() {}
