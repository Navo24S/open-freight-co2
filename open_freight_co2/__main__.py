"""python -m open_freight_co2 shipment.json   (or - for stdin)"""
import json
import sys
from pathlib import Path

from .engine import CarbonError, calculate


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    text = sys.stdin.read() if sys.argv[1] == '-' else Path(sys.argv[1]).read_text(encoding='utf-8')
    try:
        print(json.dumps(calculate(json.loads(text)), ensure_ascii=False, indent=2))
    except CarbonError as e:
        sys.exit(f'{e.code}: {e.message}')


if __name__ == '__main__':
    main()
