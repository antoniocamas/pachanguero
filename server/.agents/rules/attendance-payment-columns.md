CODENAME: DC-ATTENDANCE-COLUMNS-333

# Attendance columns

- Never collapse `signed_up`, `played` and `paid_cents`: they are separate columns. `paid_on` is when the money _arrived_, not the game date. A game is paid when `paid_cents > 0` or `paid_on` is set: an invitation is a payment of 0 € that sets `paid_on`.
