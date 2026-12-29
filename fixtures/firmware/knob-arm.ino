/* Knob arm
   Turn the knob and the servo turns the arm, 0 to 120 degrees.
   The servo is told a pulse of 900 to 2100 us: its data sheet's range. */
#include <Servo.h>

const int KNOB = A0;
const int SERVO = 9;

Servo arm;
int pulse = 1500;       // us asked for
int told = 0;           // the last one written to the serial monitor

void setup() {
  Serial.begin(115200);
  pulse = map(analogRead(KNOB), 0, 1023, 900, 2100);
  arm.writeMicroseconds(pulse);   // before attach, so that it starts there
  arm.attach(SERVO, 900, 2100);
}

void loop() {
  pulse = map(analogRead(KNOB), 0, 1023, 900, 2100);
  arm.writeMicroseconds(pulse);
  if (abs(pulse - told) >= 30) {
    Serial.print("asked for ");
    Serial.print((pulse - 900) / 10);
    Serial.println(" degrees");
    told = pulse;
  }
  delay(20);
}
