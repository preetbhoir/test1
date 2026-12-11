export type DepreciationMethod = 'straight_line' | 'declining_balance';

export interface DepreciationSummary {
  originalCost: number;
  salvageValue: number;
  accumulatedDepreciation: number;
  currentBookValue: number;
  annualDepreciation: number;
  depreciatedPercent: number;
  remainingLifeYears: number;
}

export interface DepreciationScheduleRow {
  yearNumber: number;
  calendarYear: number;
  openingBookValue: number;
  depreciationExpense: number;
  accumulatedDepreciation: number;
  closingBookValue: number;
}

const MS_PER_YEAR = 1000 * 60 * 60 * 24 * 365.25;

/**
 * Matches institutional asset register convention:
 * When estimatedLifeYears > 0, Expiry Date = Use Date + life years - 1 day.
 * When estimatedLifeYears <= 0, returns null (no fixed expiry).
 */
export function calculateExpiryDate(
  useDateStr: string,
  estimatedLifeYears: number
): string | null {
  const safeLife = Number(estimatedLifeYears) || 0;
  if (safeLife <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(useDateStr)) {
    return null;
  }
  const [y, m, d] = useDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;

  const fullYears = Math.floor(safeLife);
  const extraMonths = Math.round((safeLife - fullYears) * 12);
  dt.setUTCFullYear(dt.getUTCFullYear() + fullYears);
  if (extraMonths > 0) {
    dt.setUTCMonth(dt.getUTCMonth() + extraMonths);
  }
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().split('T')[0];
}

export function calculateAssetDepreciation(
  cost: number,
  salvageValue: number,
  useDateStr: string,
  estimatedLifeYears: number,
  method: DepreciationMethod = 'straight_line',
  asOfDate: Date = new Date()
): DepreciationSummary {
  const safeCost = Math.max(0, Number(cost) || 0);
  const safeSalvage = Math.min(safeCost, Math.max(0, Number(salvageValue) || 0));
  const safeLife = Math.max(0, Number(estimatedLifeYears) || 0);
  const depreciableBase = Math.max(0, safeCost - safeSalvage);

  if (safeLife <= 0 || safeCost <= 0) {
    return {
      originalCost: safeCost,
      salvageValue: safeSalvage,
      accumulatedDepreciation: 0,
      currentBookValue: safeCost,
      annualDepreciation: 0,
      depreciatedPercent: 0,
      remainingLifeYears: 0,
    };
  }

  const useDate = new Date(useDateStr);
  if (Number.isNaN(useDate.getTime()) || asOfDate <= useDate) {
    return {
      originalCost: safeCost,
      salvageValue: safeSalvage,
      accumulatedDepreciation: 0,
      currentBookValue: safeCost,
      annualDepreciation: depreciableBase / safeLife,
      depreciatedPercent: 0,
      remainingLifeYears: safeLife,
    };
  }

  const elapsedYears = Math.min(
    safeLife,
    Math.max(0, (asOfDate.getTime() - useDate.getTime()) / MS_PER_YEAR)
  );
  const remainingLifeYears = Math.max(0, Number((safeLife - elapsedYears).toFixed(2)));

  if (method === 'declining_balance') {
    const rate = Math.min(1, 2 / safeLife);
    let bookValue = safeCost;
    const fullYears = Math.floor(elapsedYears);
    const partialYear = elapsedYears - fullYears;

    for (let y = 0; y < fullYears; y++) {
      const dep = Math.min(bookValue - safeSalvage, bookValue * rate);
      bookValue = Math.max(safeSalvage, bookValue - Math.max(0, dep));
    }
    if (partialYear > 0 && bookValue > safeSalvage) {
      const dep = Math.min(bookValue - safeSalvage, bookValue * rate * partialYear);
      bookValue = Math.max(safeSalvage, bookValue - Math.max(0, dep));
    }

    const accumulated = Math.max(0, safeCost - bookValue);
    const currentAnnual =
      bookValue <= safeSalvage ? 0 : Math.min(bookValue - safeSalvage, bookValue * rate);
    return {
      originalCost: safeCost,
      salvageValue: safeSalvage,
      accumulatedDepreciation: Number(accumulated.toFixed(2)),
      currentBookValue: Number(bookValue.toFixed(2)),
      annualDepreciation: Number(currentAnnual.toFixed(2)),
      depreciatedPercent:
        depreciableBase > 0
          ? Number(((accumulated / depreciableBase) * 100).toFixed(1))
          : 0,
      remainingLifeYears,
    };
  }

  const annualDep = depreciableBase / safeLife;
  const accumulated = Math.min(depreciableBase, annualDep * elapsedYears);
  const bookValue = Math.max(safeSalvage, safeCost - accumulated);

  return {
    originalCost: safeCost,
    salvageValue: safeSalvage,
    accumulatedDepreciation: Number(accumulated.toFixed(2)),
    currentBookValue: Number(bookValue.toFixed(2)),
    annualDepreciation:
      elapsedYears >= safeLife ? 0 : Number(annualDep.toFixed(2)),
    depreciatedPercent:
      depreciableBase > 0
        ? Number(((accumulated / depreciableBase) * 100).toFixed(1))
        : 0,
    remainingLifeYears,
  };
}

export function generateDepreciationSchedule(
  cost: number,
  salvageValue: number,
  useDateStr: string,
  estimatedLifeYears: number,
  method: DepreciationMethod = 'straight_line'
): DepreciationScheduleRow[] {
  const safeCost = Math.max(0, Number(cost) || 0);
  const safeSalvage = Math.min(safeCost, Math.max(0, Number(salvageValue) || 0));
  const rawLife = Math.max(0, Number(estimatedLifeYears) || 0);
  if (rawLife <= 0) return [];

  const safeLife = Math.max(1, rawLife);
  const totalYears = Math.ceil(safeLife);
  const useDate = new Date(useDateStr);
  const startYear = Number.isNaN(useDate.getTime())
    ? new Date().getFullYear()
    : useDate.getFullYear();

  const rows: DepreciationScheduleRow[] = [];
  let bookValue = safeCost;
  let accumulated = 0;

  if (method === 'declining_balance') {
    const rate = Math.min(1, 2 / safeLife);
    for (let y = 1; y <= totalYears; y++) {
      const yearFraction = y <= Math.floor(safeLife) ? 1 : safeLife - Math.floor(safeLife) || 1;
      const opening = bookValue;
      let expense =
        y === totalYears
          ? Math.max(0, opening - safeSalvage)
          : Math.min(opening - safeSalvage, opening * rate * yearFraction);
      expense = Math.max(0, Number(expense.toFixed(2)));
      bookValue = Math.max(safeSalvage, Number((opening - expense).toFixed(2)));
      accumulated = Number((safeCost - bookValue).toFixed(2));
      rows.push({
        yearNumber: y,
        calendarYear: startYear + y - 1,
        openingBookValue: Number(opening.toFixed(2)),
        depreciationExpense: expense,
        accumulatedDepreciation: accumulated,
        closingBookValue: bookValue,
      });
    }
    return rows;
  }

  const depreciableBase = Math.max(0, safeCost - safeSalvage);
  const annualDep = depreciableBase / safeLife;
  for (let y = 1; y <= totalYears; y++) {
    const yearFraction = y <= Math.floor(safeLife) ? 1 : safeLife - Math.floor(safeLife) || 1;
    const opening = bookValue;
    let expense = Math.min(opening - safeSalvage, annualDep * yearFraction);
    if (y === totalYears) {
      expense = Math.max(0, opening - safeSalvage);
    }
    expense = Math.max(0, Number(expense.toFixed(2)));
    bookValue = Math.max(safeSalvage, Number((opening - expense).toFixed(2)));
    accumulated = Number((safeCost - bookValue).toFixed(2));
    rows.push({
      yearNumber: y,
      calendarYear: startYear + y - 1,
      openingBookValue: Number(opening.toFixed(2)),
      depreciationExpense: expense,
      accumulatedDepreciation: accumulated,
      closingBookValue: bookValue,
    });
  }

  return rows;
}
