"""Check receipt arithmetic and explore synthetic coverage. All inputs in MIST."""
import csv
from decimal import Decimal
from pathlib import Path
import sys

path = Path(sys.argv[1]) if len(sys.argv) == 2 else Path(__file__).with_name("observed.csv")
with path.open() as source:
    rows = list(csv.DictReader(source))
costs = {}
for row in rows:
    net = int(row["computation"]) + int(row["storage"]) - int(row["rebate"])
    if net != int(row["net"]):
        raise ValueError(row["action"])
    if row["action"] == "warm":
        continue
    if row["action"] in costs:
        raise ValueError("duplicate action")
    costs[row["action"]] = net

direct = costs["register"] + costs["direct-rotation"]
directory = costs["directory"] + costs["indexed"] + costs["indexed-rotation"]
store = costs["store-request"] + costs["store-full"]
cleanup = costs["remove-request"] + costs["remove-full"]
print("10,000 greetings, one registration and one rotation, MIST")
print("Off-chain with pre-pinned contact (chain component only)", 0)
print("Direct binding", direct)
print("Directory with first entry", directory)
print("Direct binding plus packet writes, original payer", direct + store * 10000)
print("Same, after alternate payer cleanup, combined", direct + (store + cleanup) * 10000)

# Synthetic net fee mix and exchange ratios, never a live quote.
budget = direct + costs["stale-rotation"] + costs["hold"] + costs["recover"]
print("Recovery scenario across payers, MIST", budget)
for completed in (0, 10, 100):
    for mix, large in (("small", 0), ("mixed", completed // 10)):
        if not completed and mix == "mixed":
            continue
        fees = (completed - large) * 10 + large * 100
        floor = Decimal(budget) / fees if fees else "unfunded"
        margins = [fees * rate - budget for rate in (1000, 10000, 100000)]
        print(completed, mix, "break-even MIST/unit", floor, "margins", margins)
