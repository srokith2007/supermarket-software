export function rupeesToPaise(rupees: number): number {
  return Math.round(Number(rupees || 0) * 100);
}

export function paiseToRupees(paise: number): number {
  return Math.round(Number(paise || 0)) / 100;
}

export function formatInrFromPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const formattedRupees = rupees.toLocaleString('en-IN');
  return `${sign}₹${formattedRupees}.${rem}`;
}

export function splitTaxAmounts(
  taxablePaise: number,
  gstRatePercent: number,
  isSameState: boolean
): { cgstPaise: number; sgstPaise: number; igstPaise: number; totalTaxPaise: number } {
  if (gstRatePercent <= 0 || taxablePaise <= 0) {
    return { cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalTaxPaise: 0 };
  }
  const totalTaxPaise = Math.round((taxablePaise * gstRatePercent) / 100);
  if (isSameState) {
    const cgstPaise = Math.round(totalTaxPaise / 2);
    const sgstPaise = totalTaxPaise - cgstPaise;
    return { cgstPaise, sgstPaise, igstPaise: 0, totalTaxPaise };
  }
  return { cgstPaise: 0, sgstPaise: 0, igstPaise: totalTaxPaise, totalTaxPaise };
}

export function extractTaxFromInclusiveGross(
  grossPaise: number,
  gstRatePercent: number,
  isSameState: boolean
): { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number } {
  if (gstRatePercent <= 0 || grossPaise <= 0) {
    return { taxablePaise: grossPaise, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
  }
  const taxablePaise = Math.round((grossPaise * 100) / (100 + gstRatePercent));
  const taxPaise = Math.max(0, grossPaise - taxablePaise);
  const split = splitTaxAmounts(taxablePaise, gstRatePercent, isSameState);
  // Adjust minor rounding difference so taxable + tax = grossPaise
  const diff = taxPaise - split.totalTaxPaise;
  if (isSameState) {
    return {
      taxablePaise,
      cgstPaise: split.cgstPaise + diff,
      sgstPaise: split.sgstPaise,
      igstPaise: 0,
    };
  }
  return {
    taxablePaise,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: split.igstPaise + diff,
  };
}

export function allocateBillDiscountProportionally(
  lineBases: number[],
  billDiscountPaise: number
): number[] {
  const count = lineBases.length;
  if (count === 0) return [];
  const totalBase = lineBases.reduce((acc, v) => acc + Math.max(0, v), 0);
  if (billDiscountPaise <= 0 || totalBase <= 0) {
    return lineBases.map(() => 0);
  }
  const cappedDiscount = Math.min(billDiscountPaise, totalBase);
  const allocations: number[] = [];
  let distributed = 0;

  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      allocations.push(Math.max(0, cappedDiscount - distributed));
    } else {
      const share = Math.round((Math.max(0, lineBases[i]) * cappedDiscount) / totalBase);
      allocations.push(share);
      distributed += share;
    }
  }
  return allocations;
}
