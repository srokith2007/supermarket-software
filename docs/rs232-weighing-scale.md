# RS232 weighing-scale integration

The scale connection is optional. Disable it or leave it disconnected to keep
using manual gram entry in POS. Scale readings never replace manual entry.

## Supported line formats

Select the format that matches the scale's serial output. Lines are ASCII and
must end with CR, LF, or CRLF.

- **Number with unit suffix:** `750 g` or `0.750 kg`
- **Status-prefixed:** `ST,GS,0.750 kg` or `US,GS,750 g`

The status-prefixed parser accepts `ST` (stable) or `US` (unstable), optionally
followed by `GS`, `NT`, `GROSS`, or `NET`. A leading `+` and decimal fractions
are accepted. Other vendor-specific protocols are not assumed. If a scale
cannot emit one of these forms, use a compatible scale output mode or adapter;
do not use readings until its format has been verified.

## Validation and operator flow

The configured capacity is enforced; accepted readings must be positive and
within that capacity. The app marks a reading stable only after five successive
readings remain within a 1 g range. An explicit `US` status resets that window.
Readings older than 2.5 seconds, readings exceeding the remaining batch stock,
and unstable values cannot be transferred into the weight field. The operator
must then review the populated grams and select **Add to Bill** to confirm.

**Test Connection** opens the selected port and waits up to four seconds for a
valid reading, then closes the test port. To bill from a scale, enable the
integration, save the settings, and connect. Verify COM port, baud rate, data
bits, stop bits, parity, capacity, line format, and electrical compatibility
against the scale manufacturer's documentation before use.

Automated tests use a simulated serial port. A physical scale and its cabling
are still required to verify real hardware, serial framing, and output format.
