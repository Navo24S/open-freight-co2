"""Open Freight CO2: the formulas, factors and shipping types behind Navo Carbon."""
from .engine import CarbonError, DATA, FACTOR_SET, METHOD, SHIPPING_TYPES, calculate

__all__ = ['CarbonError', 'DATA', 'FACTOR_SET', 'METHOD', 'SHIPPING_TYPES', 'calculate']
__version__ = '0.1.0'
