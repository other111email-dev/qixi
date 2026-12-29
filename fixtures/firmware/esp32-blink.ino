// The LED blinks once a second, and the button says hello.
const int LED = 4;      // GPIO4
const int BUTTON = 23;  // GPIO23, to ground when pressed

int blinks = 0;

void setup() {
  pinMode(LED, OUTPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  Serial.begin(115200);
}

void loop() {
  digitalWrite(LED, HIGH);
  delay(500);
  digitalWrite(LED, LOW);
  delay(500);
  blinks++;
  Serial.print("blink ");
  Serial.println(blinks);
  if (digitalRead(BUTTON) == LOW) Serial.println("button");
}
