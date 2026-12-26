"""Clustered intervals, paired tests, effect sizes and rater agreement. Standard library only."""

import math
from collections.abc import Callable, Sequence
from itertools import product
from random import Random
from statistics import NormalDist

# One question family: numerator and denominator of a ratio metric.
type Counts = tuple[float, float]


def ratio(rows: Sequence[Counts]) -> float | None:
    total = sum(d for _, d in rows)
    return sum(n for n, _ in rows) / total if total else None


def quantile(ordered: Sequence[float], q: float) -> float:
    position = q * (len(ordered) - 1)
    low = math.floor(position)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


def resamples(size: int, count: int, rng: Random) -> list[list[int]]:
    """Draw whole families with replacement. Reuse the draws to keep differences paired."""
    return [rng.choices(range(size), k=size) for _ in range(count)]


def tail(size: int) -> float:
    """Lower tail for a 95% interval, widened for a small number of families.

    Plain percentile intervals are too narrow with few clusters. The expanded percentile
    method replaces the normal quantile with a t quantile and an n/(n-1) variance factor.
    """
    z, v = 1.959963984540054, size - 1
    t = z + (z**3 + z) / (4 * v) + (5 * z**5 + 16 * z**3 + 3 * z) / (96 * v * v)
    return NormalDist().cdf(-t * math.sqrt(size / v))


def interval(
    statistic: Callable[[list[int]], float | None], draws: list[list[int]]
) -> tuple[float, float] | None:
    """Bootstrap 95% interval. None when undefined too often or without any spread."""
    if len(draws[0]) < 2:
        return None
    values = sorted(v for d in draws if (v := statistic(d)) is not None)
    if not values or len(values) < 0.95 * len(draws):
        return None
    q = tail(len(draws[0]))
    low, high = quantile(values, q), quantile(values, 1 - q)
    return None if high - low < 1e-12 else (low, high)


def wilson(share: float, n: int) -> tuple[float, float]:
    """95% interval for a proportion. Used when every family agrees and resampling cannot vary."""
    z2 = 1.959963984540054**2
    center = (share + z2 / (2 * n)) / (1 + z2 / n)
    half = math.sqrt(z2 * (share * (1 - share) / n + z2 / (4 * n * n))) / (1 + z2 / n)
    return max(0.0, center - half), min(1.0, center + half)


def swap_test(
    first: Sequence[Counts], second: Sequence[Counts], count: int, rng: Random
) -> float | None:
    """Two-sided paired permutation test that exchanges the two arms within whole families.

    It enumerates every exchange when that takes no more work than sampling.
    """
    first_rate, second_rate = ratio(first), ratio(second)
    if first_rate is None or second_rate is None:
        return None
    observed = abs(first_rate - second_rate)
    # Families with identical counts are unaffected by an exchange.
    base = [0.0, 0.0, 0.0, 0.0]
    moving = []
    for a, b in zip(first, second, strict=True):
        if a == b:
            base = [x + y for x, y in zip(base, (*a, *b), strict=True)]
        else:
            moving.append((*a, *b))

    def extreme(flips: Sequence[int]) -> bool:
        n1, d1, n2, d2 = base
        for flip, (a, b, c, d) in zip(flips, moving, strict=True):
            if flip:
                a, b, c, d = c, d, a, b
            n1, d1, n2, d2 = n1 + a, d1 + b, n2 + c, d2 + d
        # An undefined exchange counts against significance.
        return not (d1 and d2) or abs(n1 / d1 - n2 / d2) >= observed - 1e-12

    size = len(moving)
    if 2**size <= count:
        return sum(map(extreme, product((0, 1), repeat=size))) / 2**size
    hits = sum(extreme(rng.choices((0, 1), k=size)) for _ in range(count))
    return (hits + 1) / (count + 1)


def holm(values: Sequence[float]) -> list[float]:
    adjusted = [0.0] * len(values)
    running = 0.0
    for rank, i in enumerate(sorted(range(len(values)), key=values.__getitem__)):
        running = max(running, min(1.0, (len(values) - rank) * values[i]))
        adjusted[i] = running
    return adjusted


def cohen_h(first: float, second: float) -> float:
    return 2 * math.asin(math.sqrt(first)) - 2 * math.asin(math.sqrt(second))


def kappa(
    pairs: Sequence[tuple[str, str]], scale: Sequence[str] | None = None
) -> float | None:
    """Cohen's kappa. An ordered scale gives linear weights. None when chance agreement is total."""
    if not pairs:
        return None

    def distance(a: str, b: str) -> float:
        return abs(scale.index(a) - scale.index(b)) if scale else float(a != b)

    n = len(pairs)
    left = [a for a, _ in pairs]
    right = [b for _, b in pairs]
    expected = sum(
        distance(a, b) * left.count(a) * right.count(b)
        for a in set(left)
        for b in set(right)
    ) / (n * n)
    if not expected:
        return None
    return 1 - sum(distance(a, b) for a, b in pairs) / n / expected
