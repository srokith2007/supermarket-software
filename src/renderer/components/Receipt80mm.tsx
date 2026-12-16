
import React from 'react';
import type { SaleRecord, StoreSettings } from '@shared/types';
import { formatInrFromPaise } from '../../../electron/services/money';

interface Receipt80mmProps {
  sale: SaleRecord;
  settings: StoreSettings;
}

export const Receipt80mm: React.FC<Receipt80mmProps> = ({
  sale,
  settings,
}) => {
  const digitalMethod = sale.digitalPaymentMethod ?? 'UPI';

  return (
    <div className="mx-auto w-[300px] bg-white border border-slate-300 rounded-lg p-4 font-mono text-[11px] leading-snug text-slate-900 shadow-inner">
      <div className="text-center">
        <div className="text-sm font-bold">{settings.storeName}</div>
        <div className="text-[10px] text-slate-600">{settings.addressLine1}</div>
        <div className="text-[10px] text-slate-600">{settings.cityStatePin}</div>

        {settings.gstin && (
          <div className="text-[10px] font-semibold mt-0.5">
            GSTIN: {settings.gstin}
          </div>
        )}

        {sale.status === 'CANCELLED' && (
          <div className="mt-1 inline-block px-2 py-0.5 border border-red-600 text-red-700 font-bold text-[10px]">
            CANCELLED BILL
          </div>
        )}
      </div>

      <div className="border-t border-dashed border-slate-400 my-2.5" />

      <div className="flex justify-between text-[10px]">
        <span>
          Inv: <strong>{sale.invoiceNumber}</strong>
        </span>
        <span>
          {new Date(sale.createdAt).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          })}
        </span>
      </div>

      {sale.customerName && (
        <div className="text-[10px] mt-0.5">
          Customer: {sale.customerName}
        </div>
      )}

      <div className="border-t border-dashed border-slate-400 my-2.5" />

      <div className="space-y-2">
        {sale.lines.map((line, i) => (
          <div
            key={`${line.batchId}-${i}`}
            className="border-b border-dotted border-slate-200 pb-1.5"
          >
            <div className="font-semibold text-slate-900">
              {line.productName}
            </div>

            <div className="flex justify-between text-[10px] text-slate-600 tabular-nums mt-0.5">
              <span>
                {line.qty} {line.unit} ×{' '}
                {formatInrFromPaise(line.unitPricePaise)} (
                {line.gstRatePercent}% GST)
              </span>
              <span className="font-semibold text-slate-900">
                {formatInrFromPaise(line.lineTotalPaise)}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-dashed border-slate-400 my-2.5" />

      <div className="space-y-1 tabular-nums">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{formatInrFromPaise(sale.subtotalPaise)}</span>
        </div>

        {sale.totalDiscountPaise > 0 && (
          <div className="flex justify-between text-emerald-700">
            <span>Discount</span>
            <span>-{formatInrFromPaise(sale.totalDiscountPaise)}</span>
          </div>
        )}

        <div className="flex justify-between text-slate-600">
          <span>Taxable Value</span>
          <span>{formatInrFromPaise(sale.taxablePaise)}</span>
        </div>

        {sale.igstPaise > 0 ? (
          <div className="flex justify-between text-slate-600">
            <span>IGST</span>
            <span>{formatInrFromPaise(sale.igstPaise)}</span>
          </div>
        ) : (
          <>
            <div className="flex justify-between text-slate-600">
              <span>CGST</span>
              <span>{formatInrFromPaise(sale.cgstPaise)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>SGST</span>
              <span>{formatInrFromPaise(sale.sgstPaise)}</span>
            </div>
          </>
        )}

        {sale.roundOffPaise !== 0 && (
          <div className="flex justify-between text-slate-600">
            <span>Round Off</span>
            <span>{formatInrFromPaise(sale.roundOffPaise)}</span>
          </div>
        )}

        <div className="flex justify-between text-sm font-bold border-y border-slate-900 py-1 my-1">
          <span>TOTAL</span>
          <span>{formatInrFromPaise(sale.grandTotalPaise)}</span>
        </div>

        <div className="mt-2 space-y-1 text-[10px]">
          {sale.paymentMode === 'CASH' && (
            <div className="font-bold">
              Payment: CASH
            </div>
          )}

          {sale.paymentMode === 'DIGITAL' && (
            <div className="font-bold">
              Payment: {digitalMethod}
            </div>
          )}

          {sale.paymentMode === 'SPLIT' && (
            <>
              <div className="font-bold">
                Payment: SPLIT
              </div>

              <div className="flex justify-between">
                <span>Cash</span>
                <span>{formatInrFromPaise(sale.cashAmountPaise)}</span>
              </div>

              <div className="flex justify-between">
                <span>Digital - {digitalMethod}</span>
                <span>{formatInrFromPaise(sale.upiAmountPaise)}</span>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="text-center text-[10px] text-slate-500 mt-3">
        Thank you! Visit again.
      </div>
    </div>
  );
};
