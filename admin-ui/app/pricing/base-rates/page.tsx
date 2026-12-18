"use client";

import React, { useEffect, useState } from "react";
import { api } from "../../../services/api";

interface BaseRateRow {
  product_type: string;
  base_rate: number;
}

interface AbsoluteRateRow {
  fico: string;
  ltvRates: Record<string, number>;
}

interface AbsoluteRateGrid {
  description?: string;
  ficoLtv: AbsoluteRateRow[];
}

interface BaseRatesResponse {
  base_rates: BaseRateRow[];
  absolute_rate_grids: Record<string, AbsoluteRateGrid>;
}

const productLabels: Record<string, string> = {
  "30yr_fixed": "30-Year Fixed",
  "15yr_fixed": "15-Year Fixed",
  "10yr_fixed": "10-Year Fixed",
  "7_1_arm": "7/1 ARM",
  "5_1_arm": "5/1 ARM",
};

export default function BaseRateEditorPage() {
  const [rows, setRows] = useState<BaseRateRow[]>([]);
  const [grids, setGrids] = useState<Record<string, AbsoluteRateGrid>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    let active = true;

    api
      .get<BaseRatesResponse>("/pricing/base-rates")
      .then((res) => {
        if (!active) return;

        const data = res.data;
        if (
          !data ||
          !Array.isArray(data.base_rates) ||
          typeof data.absolute_rate_grids !== "object" ||
          data.absolute_rate_grids === null
        ) {
          throw new Error("The Base Rate API returned an unexpected response.");
        }

        setRows(data.base_rates);
        setGrids(data.absolute_rate_grids);
        setDrafts(
          Object.fromEntries(
            data.base_rates.map((row) => [
              row.product_type,
              String(row.base_rate),
            ])
          )
        );
      })
      .catch((error) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Unable to load base rates."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const updateRate = async (productType: string) => {
    const rawValue = drafts[productType]?.trim();
    const baseRate = Number(rawValue);

    if (!rawValue || !Number.isFinite(baseRate) || baseRate <= 0) {
      setSaveError("Enter a valid positive base rate.");
      setMessage("");
      return;
    }

    setSaving(productType);
    setSaveError("");
    setMessage("");

    try {
      const response = await api.put("/pricing/base-rates", {
        product_type: productType,
        base_rate: baseRate,
      });

      const savedRate = Number(response.data.base_rate);

      setRows((current) =>
        current.map((row) =>
          row.product_type === productType
            ? { ...row, base_rate: savedRate }
            : row
        )
      );
      setDrafts((current) => ({
        ...current,
        [productType]: String(savedRate),
      }));
      setMessage(
        `${productLabels[productType] ?? productType} base rate saved.`
      );
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : "Unable to save the base rate."
      );
    } finally {
      setSaving(null);
    }
  };

  const gridProducts = Object.keys(grids);

  return (
    <main className="min-h-screen bg-[#070b11] p-6 text-slate-100">
      <div className="mx-auto max-w-7xl space-y-8">
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#00d6a0]">
            Pricing configuration
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">
            Base Rate Manager
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-400">
            Manage product-level base rates and inspect independently
            configured FICO/LTV absolute rate grids. Products without an
            absolute grid continue to use the engine&apos;s shared pricing
            adjustments.
          </p>
        </header>

        {loading && (
          <div className="rounded-lg border border-white/10 bg-[#0c131d] p-5 text-sm text-slate-400">
            Loading active pricing configuration...
          </div>
        )}

        {!loading && loadError && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300"
          >
            Unable to load pricing configuration: {loadError}
          </div>
        )}

        {!loading && !loadError && (
          <>
            <section className="overflow-hidden rounded-xl border border-white/10 bg-[#0c131d]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
                <div>
                  <h2 className="font-semibold">Product base rates</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Changes are saved individually to the active pricing matrix.
                  </p>
                </div>
                <span className="rounded-full border border-white/10 px-3 py-1 text-xs text-slate-400">
                  {rows.length} configured products
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-sm">
                  <thead className="bg-white/[0.03] text-xs uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-5 py-3 text-left">Product</th>
                      <th className="px-5 py-3 text-left">Base rate (%)</th>
                      <th className="px-5 py-3 text-left">Absolute grid</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const hasGrid = Boolean(grids[row.product_type]);

                      return (
                        <tr
                          key={row.product_type}
                          className="border-t border-white/[0.07]"
                        >
                          <td className="px-5 py-4 font-medium text-slate-100">
                            {productLabels[row.product_type] ?? row.product_type}
                            <div className="mt-1 text-xs font-normal text-slate-500">
                              {row.product_type}
                            </div>
                          </td>
                          <td className="px-5 py-4">
                            <div className="flex items-center gap-2">
                              <input
                                aria-label={`${row.product_type} base rate`}
                                type="number"
                                min="0.001"
                                step="0.001"
                                value={drafts[row.product_type] ?? ""}
                                onChange={(event) =>
                                  setDrafts((current) => ({
                                    ...current,
                                    [row.product_type]: event.target.value,
                                  }))
                                }
                                className="w-32 rounded-md border border-white/10 bg-[#070b11] px-3 py-2 text-right text-slate-100 outline-none focus:border-[#00d6a0]"
                              />
                              <span className="text-slate-500">%</span>
                            </div>
                            <div className="mt-1 text-xs text-slate-500">
                              Current: {row.base_rate.toFixed(3)}%
                            </div>
                          </td>
                          <td className="px-5 py-4">
                            {hasGrid ? (
                              <span className="inline-flex rounded-full border border-[#00d6a0]/30 bg-[#00d6a0]/10 px-2.5 py-1 text-xs text-[#00d6a0]">
                                Absolute grid configured
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-slate-400">
                                Shared pricing adjustments
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-4 text-right">
                            <button
                              type="button"
                              disabled={saving !== null}
                              onClick={() => updateRate(row.product_type)}
                              className="rounded-md bg-[#00d6a0] px-4 py-2 text-xs font-semibold text-[#06110e] transition hover:bg-[#27f0bd] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {saving === row.product_type ? "Saving..." : "Save rate"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-5 py-8 text-center text-slate-500"
                        >
                          No base-rate products were returned by the API.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {(message || saveError) && (
                <div
                  role={saveError ? "alert" : "status"}
                  className={`border-t border-white/10 px-5 py-3 text-sm ${
                    saveError ? "text-red-300" : "text-[#00d6a0]"
                  }`}
                >
                  {saveError || message}
                </div>
              )}
            </section>

            <section className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">
                  Absolute FICO / LTV rate grids
                </h2>
                <p className="mt-1 text-sm text-slate-400">
                  Read-only view of the absolute grids currently present in the
                  active matrix. Values are displayed as stored.
                </p>
              </div>

              {gridProducts.length === 0 && (
                <div className="rounded-lg border border-white/10 bg-[#0c131d] p-5 text-sm text-slate-400">
                  No absolute rate grids are configured.
                </div>
              )}

              {gridProducts.map((productType) => {
                const grid = grids[productType];
                const ltvBands = Object.keys(
                  grid.ficoLtv[0]?.ltvRates ?? {}
                );

                return (
                  <div
                    key={productType}
                    className="overflow-hidden rounded-xl border border-white/10 bg-[#0c131d]"
                  >
                    <div className="border-b border-white/10 px-5 py-4">
                      <h3 className="font-semibold">
                        {productLabels[productType] ?? productType}
                      </h3>
                      {grid.description && (
                        <p className="mt-1 text-xs text-slate-400">
                          {grid.description}
                        </p>
                      )}
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[720px] text-sm">
                        <thead className="bg-white/[0.03] text-xs text-slate-400">
                          <tr>
                            <th className="sticky left-0 bg-[#111b27] px-4 py-3 text-left">
                              FICO band
                            </th>
                            {ltvBands.map((band) => (
                              <th
                                key={band}
                                className="whitespace-nowrap px-4 py-3 text-right"
                              >
                                {band}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {grid.ficoLtv.map((row) => (
                            <tr
                              key={row.fico}
                              className="border-t border-white/[0.07]"
                            >
                              <th className="sticky left-0 bg-[#0c131d] px-4 py-3 text-left font-medium text-slate-200">
                                {row.fico}
                              </th>
                              {ltvBands.map((band) => (
                                <td
                                  key={band}
                                  className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-300"
                                >
                                  {row.ltvRates[band] === undefined
                                    ? "?"
                                    : `${row.ltvRates[band].toFixed(3)}%`}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
