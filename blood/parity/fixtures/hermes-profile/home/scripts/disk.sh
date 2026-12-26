#!/bin/sh
# Says something only when there is a reason. No model is asked.
used=$(df --output=pcent / | tail -1 | tr -dc 0-9)
[ "$used" -gt 90 ] && echo "The disk is $used% full."
exit 0
