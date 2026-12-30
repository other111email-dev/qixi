/* Knob motor
   Turn the knob: the motor turns faster.
   A DRV8833 drives it. IN1 stays high; while IN2 is low the motor
   is driven, while IN2 is high it is braked. So the longer IN2 is
   low, the faster it turns. */
const int KNOB = A0;
const int IN1 = 9;
const int IN2 = 10;     // PWM

int drive = 0;          // 0 stands still, 255 is all the time
int told = -100;        // the last one sent

void setup() {
  Serial.begin(9600);
  pinMode(IN1, OUTPUT);
  digitalWrite(IN1, HIGH);
  analogWrite(IN2, 255);
}

void loop() {
  drive = map(analogRead(KNOB), 0, 1023, 0, 255);
  analogWrite(IN2, 255 - drive);
  if (abs(drive - told) >= 5) {
    Serial.println(drive);
    told = drive;
  }
  delay(20);
}
