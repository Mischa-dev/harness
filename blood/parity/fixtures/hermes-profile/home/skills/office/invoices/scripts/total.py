import csv, sys
print(sum(float(r["hours"]) * float(r["rate"]) for r in csv.DictReader(open(sys.argv[1]))))
