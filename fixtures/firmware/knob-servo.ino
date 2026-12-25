/* Knob servo
   Turn the knob and the servo's arm follows it, 0 to 180 degrees.
   While the arm is sent somewhere new, the buzzer plays a note:
   low at 0 degrees, two octaves higher at 180. */
#include <Servo.h>

const int KNOB = A0;
const int SERVO = 9;
const int BUZZER = 8;

Servo arm;
int angle = 90;         // degrees asked for
int played = 90;        // the angle of the last note
int note = 0;           // its pitch, Hz

void chirp() {          // a square wave made by hand: 1 kHz for 60 ms
  for (int i = 0; i < 60; i++) {
    digitalWrite(BUZZER, HIGH);
    delayMicroseconds(500);
    digitalWrite(BUZZER, LOW);
    delayMicroseconds(500);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(BUZZER, OUTPUT);
  arm.attach(SERVO);
  arm.write(angle);
  chirp();
}

void loop() {
  angle = map(analogRead(KNOB), 0, 1023, 0, 180);
  arm.write(angle);
  if (abs(angle - played) >= 3) {
    note = map(angle, 0, 180, 262, 1047);
    tone(BUZZER, note, 400);
    played = angle;
    Serial.println(angle);
  }
  delay(20);
}
