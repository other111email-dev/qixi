/* Blink
   The light is on for half a second, then off for half a second, over and over. */
const int LED = 9;      // the pin the light is on

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(LED, HIGH);   // on
  delay(500);                // wait 500 ms
  digitalWrite(LED, LOW);    // off
  delay(500);
}
