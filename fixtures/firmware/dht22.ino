// Reads a DHT22 on D2 every two seconds without a library, by its data sheet: pull the line low for over 1 ms, let go,
// then 40 bits, each a long or a short high after 50 µs low.
const int DATA = 2;
byte got[5];

// How long the line stays at `level` (µs); 0 when that takes too long.
unsigned int lasts(byte level) {
  unsigned long from = micros();
  while (digitalRead(DATA) == level) {
    if (micros() - from > 200) return 0;
  }
  return micros() - from;
}

bool readSensor() {
  pinMode(DATA, OUTPUT);
  digitalWrite(DATA, LOW);
  delayMicroseconds(1200);
  pinMode(DATA, INPUT_PULLUP);
  if (!lasts(HIGH)) return false;  // until it answers
  if (!lasts(LOW)) return false;   // 80 µs
  if (!lasts(HIGH)) return false;  // 80 µs
  for (int i = 0; i < 40; i++) {
    if (!lasts(LOW)) return false;
    unsigned int high = lasts(HIGH);
    if (!high) return false;
    got[i / 8] = (got[i / 8] << 1) | (high > 48);
  }
  return (byte)(got[0] + got[1] + got[2] + got[3]) == got[4];
}

void setup() {
  Serial.begin(9600);
  pinMode(DATA, INPUT_PULLUP);
}

void loop() {
  delay(2100);
  if (!readSensor()) {
    Serial.println("no answer");
    return;
  }
  float humidity = ((got[0] << 8) | got[1]) / 10.0;
  float celsius = (((got[2] & 0x7F) << 8) | got[3]) / 10.0;
  if (got[2] & 0x80) celsius = -celsius;
  Serial.print(celsius, 1);
  Serial.print(" C ");
  Serial.print(humidity, 1);
  Serial.println(" %");
}
