// The watchdog resets the chip while its I2C hardware waits with its flag up. After it the registers are as after power, and
// switching its interrupt on must not call it: nothing has happened on the bus.
#include <avr/wdt.h>

byte before __attribute__((section(".noinit")));
volatile byte calls = 0;

ISR(TWI_vect) {
  if (++calls > 5) TWCR = 0;
}

void setup() {
  wdt_disable();
  Serial.begin(115200);
  if (before != 0x5A) {
    before = 0x5A;
    digitalWrite(A4, HIGH);
    digitalWrite(A5, HIGH);
    TWDR = 0x12;
    TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTA);
    while (!(TWCR & _BV(TWINT))) {}
    Serial.println(TWCR, HEX);
    Serial.flush();
    wdt_enable(WDTO_15MS);
    while (true) {}
  }
  Serial.print(TWCR, HEX);
  Serial.print(' ');
  Serial.print(TWSR, HEX);
  Serial.print(' ');
  Serial.print(TWDR, HEX);
  TWCR = _BV(TWEN) | _BV(TWIE) | _BV(TWEA);  // as Wire.begin() does
  delay(2);
  Serial.print(' ');
  Serial.println(calls);
}
void loop() {}
