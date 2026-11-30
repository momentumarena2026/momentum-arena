"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  searchCustomers,
  getAvailableSlots,
  getAvailableBowlingSlots,
  createCustomerForBooking,
  adminCreateBooking,
  previewAdminPassCoverage,
} from "@/actions/admin-booking";
import { listEquipmentForBookingCreate } from "@/actions/admin-equipment-rental";
import { listAdminSportCoupons } from "@/actions/admin-coupons";
import {
  SPORT_INFO,
  SIZE_INFO,
  formatHourRangeCompact,
  formatHoursAsRanges,
  formatHourMinuteCompact,
  ALL_SPORTS,
} from "@/lib/court-config";
import { formatPrice } from "@/lib/pricing";
import { getTodayIST } from "@/lib/ist-date";
import { PhoneInput } from "@/components/ui/phone-input";
import { hasConsecutiveRun } from "@/lib/consecutive-slots";
import {
  computeAutoApplyDiscount,
  type ActiveSportPromo,
} from "@/lib/auto-apply-promo";
import type {
  BookingCategory,
  ConfigSize,
  CourtZone,
  Sport,
} from "@prisma/client";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CourtConfigRow {
  id: string;
  sport: Sport;
  size: ConfigSize;
  label: string;
  position: string;
  widthFt: number;
  lengthFt: number;
  zones: CourtZone[];
  isActive: boolean;
  // BOWLING_MACHINE flips the slot picker into 30-min mode end-to-end;
  // every other category (or null) stays on the legacy hourly path.
  category: BookingCategory | null;
}

interface SlotInfo {
  hour: number;
  // Set only for bowling-machine slots (0 or 30). Undefined on the
  // hourly path so legacy callers can keep treating the slot as
  // a whole hour.
  minute?: 0 | 30;
  price: number;
  available: boolean;
  blocked: boolean;
}

interface CustomerInfo {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}

type PaymentMethod = "CASH" | "UPI_QR" | "RAZORPAY" | "FREE";

const SPORT_EMOJIS: Record<Sport, string> = {
  CRICKET: "\u{1F3CF}",
  FOOTBALL: "\u26BD",
  PICKLEBALL: "\u{1F3D3}",
  TABLE_TENNIS: "\u{1F3D3}",
};

const PAYMENT_OPTIONS: { value: PaymentMethod; label: string }[] = [
  { value: "CASH", label: "Cash" },
  { value: "UPI_QR", label: "UPI QR" },
  { value: "RAZORPAY", label: "Razorpay (Manual)" },
  { value: "FREE", label: "Free (Complimentary)" },
];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function CreateBookingForm({
  courtConfigs,
  prefillCourtConfigId,
  prefillDate,
  prefillHour,
  pickleballPromo,
}: {
  courtConfigs: CourtConfigRow[];
  prefillCourtConfigId?: string;
  prefillDate?: string;
  prefillHour?: number;
  /**
   * Active pickleball coupon snapshot (from getActiveSportPromo). When
   * non-null AND percentOff is set, the form surfaces an "Apply 25% off
   * (PICKLEBALL25)" checkbox on the payment step. When admin disables
   * the coupon in /admin/coupons, the parent server component
   * re-fetches this as null on the next request → checkbox vanishes
   * with no extra client wiring.
   */
  pickleballPromo: ActiveSportPromo | null;
}) {
  const router = useRouter();

  // Derive prefill values from URL params
  const prefillConfig = prefillCourtConfigId
    ? courtConfigs.find((c) => c.id === prefillCourtConfigId)
    : undefined;

  // Wizard step — skip to step 2 if prefilled from calendar
  const [step, setStep] = useState(prefillConfig ? 2 : 1);

  // Step 1 state
  const [selectedSport, setSelectedSport] = useState<Sport | null>(
    prefillConfig?.sport ?? null
  );
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(
    prefillCourtConfigId ?? null
  );

  // Step 2 state
  const [date, setDate] = useState(prefillDate ?? "");
  const [slots, setSlots] = useState<SlotInfo[]>([]);
  // Hourly picks (cricket / football / pickleball etc.). Always a
  // sorted ascending list of start-hours.
  const [selectedHours, setSelectedHours] = useState<number[]>([]);
  // Bowling Machine 30-min picks. Parallel to selectedHours; only one
  // of the two is ever non-empty (driven by the selected config's
  // category). Cleared whenever the court / date changes so a stale
  // hourly pick can't slip into a bowling submit and vice-versa.
  const [selectedBowlingSlots, setSelectedBowlingSlots] = useState<
    Array<{ hour: number; minute: 0 | 30 }>
  >([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState("");

  // Step 3 state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CustomerInfo[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerInfo | null>(
    null
  );
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [createCustomerLoading, setCreateCustomerLoading] = useState(false);
  const [customerError, setCustomerError] = useState("");

  // Step 4 state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  // "Book with customer's pass" — preview computed whenever the
  // customer/court/date/slots change; the checkbox only renders when a
  // pass actually covers something.
  const [payWithPass, setPayWithPass] = useState(false);
  const [passPreview, setPassPreview] = useState<Awaited<
    ReturnType<typeof previewAdminPassCoverage>
  > | null>(null);
  const [razorpayPaymentId, setRazorpayPaymentId] = useState("");
  const [note, setNote] = useState("");

  // Recompute the pass-coverage preview when the pieces are in place.
  useEffect(() => {
    const usingBowlingSel = selectedBowlingSlots.length > 0;
    if (
      !selectedCustomer ||
      !selectedConfigId ||
      !date ||
      (selectedHours.length === 0 && !usingBowlingSel)
    ) {
      setPassPreview(null);
      setPayWithPass(false);
      return;
    }
    let cancelled = false;
    void previewAdminPassCoverage({
      userId: selectedCustomer.id,
      courtConfigId: selectedConfigId,
      date,
      hours: usingBowlingSel ? [] : selectedHours.slice().sort((a, b) => a - b),
      bowlingSlots: usingBowlingSel ? selectedBowlingSlots : undefined,
    })
      .then((res) => {
        if (cancelled) return;
        setPassPreview(res);
        if (!res.eligible) setPayWithPass(false);
      })
      .catch(() => {
        if (!cancelled) setPassPreview(null);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedCustomer?.id,
    selectedConfigId,
    date,
    selectedHours.join(","),
    selectedBowlingSlots.map((sl) => `${sl.hour}:${sl.minute}`).join(","),
  ]);
  // Partial-payment flow: admin records how much the customer has paid
  // against the slot price (via static QR, cash in hand, or Razorpay).
  // Remainder is collected at the venue. isPartial=false means the full
  // amount behaves exactly like before.
  const [isPartial, setIsPartial] = useState(false);
  const [advanceAmountStr, setAdvanceAmountStr] = useState("");
  // Method the customer used to pay the advance. Independent of the main
  // paymentMethod radio because partial advances are always collected either
  // as cash-in-hand or via the venue's static UPI QR — Razorpay isn't in
  // play here (admin can't charge a card on the customer's behalf).
  const [advanceMethod, setAdvanceMethod] = useState<"CASH" | "UPI_QR">("CASH");
  // Custom total. Always editable, defaults to the slot-sum the moment
  // hours are picked. Admin can overwrite it to negotiate a regular's
  // rate, log a corporate price, or record exactly what the customer
  // paid through any payment channel (including Razorpay) — without
  // first hunting for a "use custom amount" toggle.
  // Stored as a string so the input can be empty while typing.
  const [customAmountStr, setCustomAmountStr] = useState("");
  // Pickleball launch coupon (PICKLEBALL25). Checkbox is shown only
  // when selectedSport === PICKLEBALL + the promo is live + we're not
  // doing a FREE booking. Mutually exclusive with customAmountStr —
  // when applied, the action computes the discount server-side from
  // the live coupon row, so we don't trust the client to do the math.
  // Any coupon valid for the chosen sport, not just the auto-apply promo:
  // admins routinely honour a code the customer quotes at the counter, and
  // hardcoding one promo meant swapping it left them with no way to do that.
  // The server re-validates whichever code is picked, so this list is only
  // a convenience.
  const [couponOptions, setCouponOptions] = useState<
    {
      code: string;
      description: string | null;
      type: string;
      value: number;
      maxDiscount: number | null;
      autoApply: boolean;
      /** "First Time only · once per customer", when the coupon can't
       *  apply to every customer. Shown so a server rejection isn't a
       *  surprise. */
      restrictedNote: string | null;
      /** Conditions this form can check against the slots on screen —
       *  see `slotConditions` in lib/admin-coupon-options.ts. */
      minConsecutiveSlots: number | null;
      bookingDateFrom: string | null;
      bookingDateTo: string | null;
    }[]
  >([]);
  const [selectedCouponCode, setSelectedCouponCode] = useState("");

  // Equipment rentals attached at create time. `catalog` is the live
  // list of Equipment rows matching the picked court (sport +
  // category), fetched once we know the court. `selectedEquipment`
  // is a Map<equipmentId, quantity> — admin scales each pick by the
  // qty input next to it. Per-row cost = pricePerHour × qty ×
  // slotCount, billed the same way the post-create EquipmentEditor
  // does so adding now vs adding later costs identical rupees.
  interface EquipmentCatalogRow {
    id: string;
    name: string;
    pricePerUnitPaise: number;
    sport: string | null;
    category: string | null;
  }
  const [equipmentCatalog, setEquipmentCatalog] = useState<EquipmentCatalogRow[]>(
    [],
  );
  const [equipmentLoading, setEquipmentLoading] = useState(false);
  const [selectedEquipment, setSelectedEquipment] = useState<
    Record<string, number>
  >({});

  // Step 5 state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  // Track if prefilled hour has already been applied
  const prefillApplied = useRef(false);

  // Debounce ref
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---------------------------------------------------------------------------
  // Derived
  // ---------------------------------------------------------------------------

  // Only show sports that have at least one active config
  const activeSports = ALL_SPORTS.filter((s) =>
    courtConfigs.some((c) => c.sport === s)
  );

  const filteredConfigs = selectedSport
    ? courtConfigs.filter((c) => c.sport === selectedSport)
    : [];

  const selectedConfig = courtConfigs.find((c) => c.id === selectedConfigId);
  // Flips the slot picker into 30-min mode and the submit payload from
  // hours[] to bowlingSlots[]. Driven entirely by the court config —
  // admin can't pick a different mode for the same court.
  const isBowlingConfig = selectedConfig?.category === "BOWLING_MACHINE";

  // Hourly path sums prices from selectedHours; bowling path sums
  // from selectedBowlingSlots. Only one branch contributes at a time.
  const totalPrice = isBowlingConfig
    ? selectedBowlingSlots.reduce((sum, s) => {
        const slot = slots.find(
          (x) => x.hour === s.hour && x.minute === s.minute,
        );
        return sum + (slot?.price ?? 0);
      }, 0)
    : selectedHours.reduce((sum, h) => {
        const slot = slots.find((s) => s.hour === h && s.minute === undefined);
        return sum + (slot?.price ?? 0);
      }, 0);
  // The same slots as `totalPrice`, kept UNSUMMED. A TARGET_PRICE coupon
  // ("one price, all day") is priced per slot, so a total cannot express
  // it — see lib/auto-apply-promo.ts.
  const selectedSlotPrices = isBowlingConfig
    ? selectedBowlingSlots.map(
        (s) =>
          slots.find((x) => x.hour === s.hour && x.minute === s.minute)?.price ?? 0,
      )
    : selectedHours.map(
        (h) => slots.find((s) => s.hour === h && s.minute === undefined)?.price ?? 0,
      );
  const selectedSlotCount = isBowlingConfig
    ? selectedBowlingSlots.length
    : selectedHours.length;

  // Equipment subtotal in rupees. Mirrors the server pricing exactly
  // (qty × pricePerHour × slotCount, in paise, rounded to rupees) so
  // the displayed figure equals what the booking will be charged.
  const equipmentTotalRupees = Math.round(
    Object.entries(selectedEquipment).reduce((sum, [id, qty]) => {
      const row = equipmentCatalog.find((r) => r.id === id);
      if (!row || qty <= 0) return sum;
      return sum + row.pricePerUnitPaise * qty * Math.max(1, selectedSlotCount);
    }, 0) / 100,
  );

  // Effective total — admin's typed value wins when present + valid,
  // falls back to the slot sum. Used everywhere downstream (partial-
  // advance validation, review summary, submit payload). FREE bookings
  // are always ₹0 — the input is locked there.
  const parsedCustom = parseInt(customAmountStr, 10);
  const customAmountValid =
    customAmountStr.trim().length > 0 &&
    Number.isFinite(parsedCustom) &&
    parsedCustom >= 0 &&
    (paymentMethod !== "FREE" ? parsedCustom > 0 : parsedCustom === 0);
  const customAmountOverride = customAmountValid && parsedCustom !== totalPrice;

  // Pickleball coupon discount preview — only when the box is ticked.
  // Math uses the same formula the server applies (Math.floor via
  // computeAutoApplyDiscount in lib/auto-apply-promo.ts), so the
  // summary number matches what the customer's receipt will show.
  const showCouponBox = couponOptions.length > 0 && paymentMethod !== "FREE";
  const selectedCoupon =
    couponOptions.find((c) => c.code === selectedCouponCode) || null;
  // Mirrors the server's math in actions/coupon-validation.ts: PERCENTAGE
  // `value` is basis points and honours maxDiscount; FLAT `value` is
  // rupees OFF; TARGET_PRICE `value` is the price the customer ENDS UP
  // paying per slot. Preview only — the booking is priced from the
  // server's own validation, which is why the ₹500 this used to show was
  // never actually charged. It was still wrong where it mattered: the
  // counter reads this number out loud and collects that much cash.
  /**
   * Why the selected coupon will NOT apply to what is on screen — or
   * null when it will.
   *
   * The desk reads the preview figure out loud and collects it, so a
   * preview that ignores a condition is worse than showing none. The
   * server re-checks all of this and refuses the whole booking with
   * the same reason; this just moves the discovery to before the
   * customer has been quoted a number.
   *
   * Only conditions the ADMIN CAN FIX BY CHANGING THE SELECTION live
   * here. Per-customer rules stay in `restrictedNote`, because no
   * amount of re-picking slots resolves them.
   */
  const couponBlockedReason: string | null = (() => {
    if (!showCouponBox || !selectedCoupon) return null;
    const need = selectedCoupon.minConsecutiveSlots;
    if (need && need > 1) {
      // Bowling-machine picks are half-hour slots and this offer shape
      // does not describe them; the coupons that carry the condition
      // exclude that category anyway.
      const hours = isBowlingConfig ? [] : selectedHours;
      if (!hasConsecutiveRun(hours, need)) {
        return `Needs ${need} hours back-to-back — pick ${need} in a row for this rate`;
      }
    }
    const from = selectedCoupon.bookingDateFrom;
    const to = selectedCoupon.bookingDateTo;
    if ((from || to) && date) {
      if ((from && date < from) || (to && date > to)) {
        return from && to
          ? `Only for play dates ${from} to ${to}`
          : `Only for play dates ${from ?? to}`;
      }
    }
    return null;
  })();

  const couponDiscount = (() => {
    if (!showCouponBox || !selectedCoupon) return 0;
    // A blocked coupon previews zero rather than a figure the server
    // is about to refuse.
    if (couponBlockedReason) return 0;
    if (selectedCoupon.type === "PERCENTAGE") {
      const raw = Math.floor((totalPrice * selectedCoupon.value) / 10000);
      return selectedCoupon.maxDiscount !== null
        ? Math.min(raw, selectedCoupon.maxDiscount)
        : raw;
    }
    if (selectedCoupon.type === "TARGET_PRICE") {
      // Per slot, floored at zero each — a slot already cheaper than the
      // target is left alone and does not subsidise a dearer one.
      // Reading it as FLAT took a ₹2,000 hour to ₹500 instead of ₹1,500:
      // the opposite of the offer.
      const raw = selectedSlotPrices.reduce(
        (sum, price) => sum + Math.max(0, price - selectedCoupon.value),
        0,
      );
      return selectedCoupon.maxDiscount !== null
        ? Math.min(raw, selectedCoupon.maxDiscount)
        : raw;
    }
    return Math.min(selectedCoupon.value, totalPrice);
  })();

  // Effective total includes the equipment rentals unless the admin
  // typed a custom amount (which is treated as inclusive of
  // equipment, same convention the server uses). FREE bookings are
  // always ₹0, the input is locked there.
  const effectiveTotal =
    paymentMethod === "FREE"
      ? 0
      : couponDiscount > 0
        ? totalPrice - couponDiscount + equipmentTotalRupees
        : customAmountValid
          ? parsedCustom
          : totalPrice + equipmentTotalRupees;

  const today = getTodayIST();
  const maxDate = new Date(Date.now() + 30 * 86400000)
    .toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  // ---------------------------------------------------------------------------
  // Fetch slots when date or config changes
  // ---------------------------------------------------------------------------

  const fetchSlots = useCallback(async () => {
    if (!selectedConfigId || !date) return;
    setSlotsLoading(true);
    setSlotsError("");
    setSelectedHours([]);
    setSelectedBowlingSlots([]);
    try {
      // Bowling Machine has its own 30-min availability fetcher
      // (server checks bowling operating hours, zone overlap, blocks,
      // active holds). Everything else stays on the hourly fetcher.
      const result = isBowlingConfig
        ? await getAvailableBowlingSlots(selectedConfigId, date)
        : await getAvailableSlots(selectedConfigId, date);
      if (result.success) {
        // Bowling slots ship with a minute field (0 or 30); hourly
        // slots don't. Normalise to the SlotInfo shape either way.
        const normalised: SlotInfo[] = result.slots.map((s) =>
          "minute" in s && s.minute !== undefined
            ? {
                hour: s.hour,
                minute: s.minute as 0 | 30,
                price: s.price,
                available: s.available,
                blocked: s.blocked,
              }
            : {
                hour: s.hour,
                price: s.price,
                available: s.available,
                blocked: s.blocked,
              },
        );
        setSlots(normalised);
        // Auto-select prefilled hour if available (only on first
        // load, hourly path only — bowling has no calendar prefill).
        if (
          !isBowlingConfig &&
          !prefillApplied.current &&
          prefillHour !== undefined &&
          normalised.some(
            (s) => s.hour === prefillHour && s.minute === undefined && s.available,
          )
        ) {
          prefillApplied.current = true;
          setSelectedHours([prefillHour]);
        }
      } else {
        setSlotsError(result.error);
        setSlots([]);
      }
    } catch {
      setSlotsError("Failed to load slots");
      setSlots([]);
    } finally {
      setSlotsLoading(false);
    }
    // isBowlingConfig is derived from selectedConfigId — listed
    // explicitly so a court swap between hourly and bowling courts
    // re-fetches with the right helper.
  }, [selectedConfigId, date, isBowlingConfig]);

  useEffect(() => {
    fetchSlots();
  }, [fetchSlots]);

  // Drop a stale coupon tick the moment the picker stops being valid —
  // e.g. admin selects PICKLEBALL, ticks the box, then jumps back to a
  // cricket court, or flips paymentMethod to FREE. The derived
  // `showCouponBox` already hides the UI, but without this the boolean
  // state lingers and the submit payload would still send
  // applyCouponCode (action would 400, but cheaper to never send it).
  useEffect(() => {
    if (!showCouponBox && selectedCouponCode) {
      setSelectedCouponCode("");
    }
  }, [showCouponBox, selectedCouponCode]);

  // Load the coupons that are live for the chosen sport/category. Runs on
  // every sport or court change so the picker never offers a code the
  // server would reject. A failure just leaves the picker hidden — the
  // booking still goes through at full price.
  useEffect(() => {
    let cancelled = false;
    if (!selectedSport) {
      setCouponOptions([]);
      return;
    }
    listAdminSportCoupons(selectedSport, selectedConfig?.category ?? null)
      .then((rows) => {
        if (!cancelled) setCouponOptions(rows);
      })
      .catch(() => {
        if (!cancelled) setCouponOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSport, selectedConfig?.category]);

  // ---------------------------------------------------------------------------
  // Fetch equipment catalog when the selected court changes
  // ---------------------------------------------------------------------------

  // Re-fetch the equipment catalog whenever the picked court changes
  // (sport or category may have changed). Resets selectedEquipment
  // so a stale cricket-bat pick can't follow the admin into a
  // football booking.
  useEffect(() => {
    let cancelled = false;
    if (!selectedConfig) {
      setEquipmentCatalog([]);
      setSelectedEquipment({});
      return;
    }
    setEquipmentLoading(true);
    setSelectedEquipment({});
    listEquipmentForBookingCreate(
      selectedConfig.sport,
      selectedConfig.category,
    )
      .then((rows) => {
        if (cancelled) return;
        setEquipmentCatalog(rows);
      })
      .catch(() => {
        if (!cancelled) setEquipmentCatalog([]);
      })
      .finally(() => {
        if (!cancelled) setEquipmentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedConfig]);

  // ---------------------------------------------------------------------------
  // Customer search with debounce
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearchLoading(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const result = await searchCustomers(searchQuery.trim());
        if (result.success) {
          setSearchResults(result.customers);
        }
      } catch {
        // ignore
      } finally {
        setSearchLoading(false);
      }
    }, 300);

    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [searchQuery]);

  // ---------------------------------------------------------------------------
  // Create new customer
  // ---------------------------------------------------------------------------

  async function handleCreateCustomer() {
    if (!newName.trim() || !newPhone.trim()) return;
    setCreateCustomerLoading(true);
    setCustomerError("");
    try {
      const result = await createCustomerForBooking({
        name: newName.trim(),
        phone: newPhone.trim(),
        email: newEmail.trim() || undefined,
      });
      if (result.success) {
        setSelectedCustomer({
          id: result.userId,
          name: newName.trim(),
          email: newEmail.trim() || null,
          phone: newPhone.trim(),
        });
        setShowNewCustomer(false);
      } else {
        setCustomerError(result.error);
      }
    } catch {
      setCustomerError("Failed to create customer");
    } finally {
      setCreateCustomerLoading(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Submit booking
  // ---------------------------------------------------------------------------

  async function handleSubmit() {
    if (!selectedConfigId || !date || !selectedCustomer) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      // Parse advance. 0 is a valid advance (admin books without
      // collecting money upfront — full amount becomes cash-on-arrival)
      // so we admit any non-negative integer here, not just > 0.
      const parsedAdvance = isPartial ? parseInt(advanceAmountStr, 10) : NaN;
      const advanceAmount =
        isPartial && Number.isFinite(parsedAdvance) && parsedAdvance >= 0
          ? parsedAdvance
          : undefined;

      // When partial, the advance method the customer used IS the payment
      // method being recorded on the booking. The remainder gets its own
      // method captured later via the "mark collected" flow.
      const effectivePaymentMethod: PaymentMethod =
        isPartial && advanceAmount !== undefined ? advanceMethod : paymentMethod;

      // Coupon and custom-amount override are mutually exclusive (the
      // action rejects both together because the discount is computed
      // server-side from the live coupon row, while custom amount
      // bypasses pricing entirely). When the box is ticked we drop the
      // override even if the field has a stale value in it.
      const applyCouponCode =
        showCouponBox && selectedCouponCode ? selectedCouponCode : undefined;

      // Only pass customTotalAmount when admin entered a value that
      // differs from the slot-sum AND no coupon is in play — otherwise
      // let the server compute from slot prices as usual (keeps
      // Booking.originalAmount null when no override was applied).
      const customTotalAmount =
        !applyCouponCode && customAmountOverride ? parsedCustom : undefined;

      // Reduce selectedEquipment Map → array shape the action wants.
      // Only ship entries with qty > 0; the server still re-validates
      // each id against the live Equipment row + isActive flag.
      const equipmentPayload = Object.entries(selectedEquipment)
        .filter(([, qty]) => qty > 0)
        .map(([equipmentId, quantity]) => ({ equipmentId, quantity }));

      // Bowling courts ship `bowlingSlots` instead of `hours`; the
      // action branches on the court's category and rejects mismatched
      // payloads. Keep `hours: []` on the bowling path so the union
      // type still satisfies the contract.
      const result = await adminCreateBooking({
        courtConfigId: selectedConfigId,
        date,
        hours: isBowlingConfig
          ? []
          : selectedHours.slice().sort((a, b) => a - b),
        bowlingSlots: isBowlingConfig
          ? selectedBowlingSlots
              .slice()
              .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute))
          : undefined,
        userId: selectedCustomer.id,
        paymentMethod: effectivePaymentMethod,
        razorpayPaymentId:
          effectivePaymentMethod === "RAZORPAY" ? razorpayPaymentId : undefined,
        advanceAmount,
        customTotalAmount,
        applyCouponCode,
        equipment: equipmentPayload.length > 0 ? equipmentPayload : undefined,
        payWithPass: payWithPass || undefined,
        note: note.trim() || undefined,
      });
      if (result.success) {
        router.push(`/admin/bookings/${result.bookingId}`);
      } else {
        setSubmitError(result.error);
      }
    } catch {
      setSubmitError("Failed to create booking");
    } finally {
      setSubmitting(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Toggle hour selection
  // ---------------------------------------------------------------------------

  function toggleHour(hour: number) {
    setSelectedHours((prev) =>
      prev.includes(hour) ? prev.filter((h) => h !== hour) : [...prev, hour]
    );
  }

  // Bowling 30-min picks use {hour, minute} pairs. The two-state
  // dance (selectedHours vs selectedBowlingSlots) keeps the hourly
  // and bowling click handlers as separate, simple functions instead
  // of one generic toggle that has to branch on tile shape.
  function toggleBowlingSlot(hour: number, minute: 0 | 30) {
    setSelectedBowlingSlots((prev) => {
      const has = prev.some((s) => s.hour === hour && s.minute === minute);
      return has
        ? prev.filter((s) => !(s.hour === hour && s.minute === minute))
        : [...prev, { hour, minute }];
    });
  }

  // ---------------------------------------------------------------------------
  // Step indicators
  // ---------------------------------------------------------------------------

  const steps = [
    "Sport & Court",
    "Date & Slots",
    "Customer",
    "Payment",
    "Review",
  ];

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="space-y-6">
      {/* Step indicators */}
      <div className="flex items-center gap-2">
        {steps.map((label, i) => {
          const stepNum = i + 1;
          const isActive = step === stepNum;
          const isCompleted = step > stepNum;
          return (
            <div key={label} className="flex items-center gap-2">
              {i > 0 && (
                <div
                  className={`h-px w-6 ${isCompleted ? "bg-emerald-500" : "bg-zinc-700"}`}
                />
              )}
              <div
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                    : isCompleted
                      ? "bg-emerald-500/10 text-emerald-500"
                      : "bg-zinc-800 text-zinc-500"
                }`}
              >
                <span>{stepNum}</span>
                <span className="hidden sm:inline">{label}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* ------------------------------------------------------------------- */}
      {/* Step 1: Sport & Court */}
      {/* ------------------------------------------------------------------- */}
      {step === 1 && (
        <div className="space-y-6">
          {/* Sport selection */}
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-white">Select Sport</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {activeSports.map((sport) => {
                const info = SPORT_INFO[sport];
                const isSelected = selectedSport === sport;
                return (
                  <button
                    key={sport}
                    onClick={() => {
                      setSelectedSport(sport);
                      setSelectedConfigId(null);
                    }}
                    className={`rounded-xl border p-4 text-center transition-all ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-500/10 text-white"
                        : "border-zinc-700 bg-zinc-800/50 text-zinc-400 hover:border-zinc-600 hover:bg-zinc-800"
                    }`}
                  >
                    <div className="text-2xl">{SPORT_EMOJIS[sport]}</div>
                    <div className="mt-1 text-sm font-medium">{info.name}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Court config selection */}
          {selectedSport && (
            <div className="space-y-3">
              <h2 className="text-lg font-semibold text-white">
                Select Court Configuration
              </h2>
              {filteredConfigs.length === 0 ? (
                <p className="text-sm text-zinc-500">
                  No active configurations for this sport.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredConfigs.map((config) => {
                    const isSelected = selectedConfigId === config.id;
                    const sizeInfo = SIZE_INFO[config.size];
                    return (
                      <button
                        key={config.id}
                        onClick={() => setSelectedConfigId(config.id)}
                        className={`rounded-xl border p-4 text-left transition-all ${
                          isSelected
                            ? "border-emerald-500 bg-emerald-500/10"
                            : "border-zinc-700 bg-zinc-800/50 hover:border-zinc-600 hover:bg-zinc-800"
                        }`}
                      >
                        <div className="text-sm font-medium text-white">
                          {config.label}
                        </div>
                        <div className="mt-1 text-xs text-zinc-400">
                          {sizeInfo.name} &middot; {config.widthFt}ft &times;{" "}
                          {config.lengthFt}ft
                        </div>
                        <div className="mt-1 text-[10px] text-zinc-500">
                          Zones: {config.zones.join(", ")}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button
              disabled={!selectedConfigId}
              onClick={() => setStep(2)}
              className="rounded-lg bg-emerald-600 px-6 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Step 2: Date & Slots */}
      {/* ------------------------------------------------------------------- */}
      {step === 2 && (
        <div className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-white">
              Select Date & Time Slots
            </h2>

            <input
              type="date"
              value={date}
              min={today}
              max={maxDate}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {date && slotsLoading && (
            <p className="text-sm text-zinc-400">Loading available slots...</p>
          )}

          {slotsError && (
            <p className="text-sm text-red-400">{slotsError}</p>
          )}

          {date && !slotsLoading && slots.length > 0 && (
            <div className="space-y-3">
              <p className="text-xs text-zinc-500">
                Tap to select time slots. Green = available, Red = booked, Gray
                = blocked.
              </p>
              {/* Bowling courts render 30-min slots with the actual
                  time-of-day range (e.g. "5pm - 5:30pm") and the
                  same column count as the hourly grid above so the
                  two pickers look consistent. Hourly courts keep
                  the existing 1-hour tile UI. */}
              <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-10 gap-2">
                {slots.map((slot) => {
                  const isSelected = isBowlingConfig
                    ? selectedBowlingSlots.some(
                        (s) => s.hour === slot.hour && s.minute === slot.minute,
                      )
                    : selectedHours.includes(slot.hour);
                  let classes =
                    "rounded-lg border px-2 py-2 text-xs font-medium text-center transition-all ";

                  if (slot.blocked) {
                    classes +=
                      "border-zinc-700 bg-zinc-800/40 text-zinc-600 cursor-not-allowed";
                  } else if (!slot.available) {
                    classes +=
                      "border-red-500/30 bg-red-500/10 text-red-400 cursor-not-allowed";
                  } else if (isSelected) {
                    classes +=
                      "border-emerald-500 bg-emerald-500/20 text-emerald-300 cursor-pointer";
                  } else {
                    classes +=
                      "border-zinc-700 bg-zinc-800/50 text-zinc-300 hover:border-emerald-500/50 cursor-pointer";
                  }

                  const key =
                    slot.minute !== undefined
                      ? `${slot.hour}:${slot.minute}`
                      : `${slot.hour}`;
                  const label =
                    slot.minute !== undefined
                      ? `${formatHourMinuteCompact(slot.hour * 60 + slot.minute)} - ${formatHourMinuteCompact(slot.hour * 60 + slot.minute + 30)}`
                      : formatHourRangeCompact(slot.hour);
                  return (
                    <button
                      key={key}
                      disabled={!slot.available}
                      onClick={() =>
                        isBowlingConfig && slot.minute !== undefined
                          ? toggleBowlingSlot(slot.hour, slot.minute)
                          : toggleHour(slot.hour)
                      }
                      className={classes}
                    >
                      <div>{label}</div>
                      <div className="text-[10px] mt-0.5 opacity-70">
                        {formatPrice(slot.price)}
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedSlotCount > 0 && (
                <div className="rounded-lg border border-zinc-700 bg-zinc-800/50 p-3 flex items-center justify-between">
                  <span className="text-sm text-zinc-400">
                    {selectedSlotCount}{" "}
                    {isBowlingConfig ? "× 30-min" : "slot"}
                    {selectedSlotCount !== 1 && !isBowlingConfig ? "s" : ""}{" "}
                    selected
                  </span>
                  <span className="text-lg font-bold text-emerald-400">
                    {formatPrice(totalPrice)}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-between">
            <button
              onClick={() => setStep(1)}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-6 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-700"
            >
              Back
            </button>
            <button
              disabled={selectedSlotCount === 0}
              onClick={() => setStep(3)}
              className="rounded-lg bg-emerald-600 px-6 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Step 3: Customer */}
      {/* ------------------------------------------------------------------- */}
      {step === 3 && (
        <div className="space-y-6">
          <h2 className="text-lg font-semibold text-white">Select Customer</h2>

          {selectedCustomer ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-white">
                  {selectedCustomer.name}
                </p>
                <p className="text-xs text-zinc-400">
                  {selectedCustomer.phone}
                  {selectedCustomer.email
                    ? ` \u00B7 ${selectedCustomer.email}`
                    : ""}
                </p>
              </div>
              <button
                onClick={() => {
                  setSelectedCustomer(null);
                  setSearchQuery("");
                  setSearchResults([]);
                }}
                className="text-xs text-zinc-400 hover:text-white"
              >
                Change
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Search */}
              {!showNewCustomer && (
                <div className="space-y-2">
                  <input
                    type="text"
                    placeholder="Search by name, email, or phone..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                  {searchLoading && (
                    <p className="text-xs text-zinc-500">Searching...</p>
                  )}
                  {searchResults.length > 0 && (
                    <div className="rounded-lg border border-zinc-700 bg-zinc-800 divide-y divide-zinc-700 max-h-60 overflow-y-auto">
                      {searchResults.map((customer) => (
                        <button
                          key={customer.id}
                          onClick={() => {
                            setSelectedCustomer(customer);
                            setSearchQuery("");
                            setSearchResults([]);
                          }}
                          className="w-full px-4 py-3 text-left hover:bg-zinc-700/50 transition-colors"
                        >
                          <p className="text-sm font-medium text-white">
                            {customer.name}
                          </p>
                          <p className="text-xs text-zinc-400">
                            {customer.phone}
                            {customer.email ? ` \u00B7 ${customer.email}` : ""}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                  {searchQuery.trim().length >= 2 &&
                    !searchLoading &&
                    searchResults.length === 0 && (
                      <p className="text-xs text-zinc-500">
                        No customers found.
                      </p>
                    )}
                </div>
              )}

              {/* Toggle new customer */}
              <button
                onClick={() => setShowNewCustomer(!showNewCustomer)}
                className="text-sm text-emerald-400 hover:text-emerald-300"
              >
                {showNewCustomer
                  ? "\u2190 Back to search"
                  : "+ Create new customer"}
              </button>

              {/* New customer form */}
              {showNewCustomer && (
                <div className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-800/50 p-4">
                  <input
                    type="text"
                    placeholder="Name *"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <PhoneInput
                    value={newPhone}
                    onChange={setNewPhone}
                    placeholder="10-digit phone *"
                    required
                  />
                  <input
                    type="email"
                    placeholder="Email (optional)"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
                  />
                  {customerError && (
                    <p className="text-xs text-red-400">{customerError}</p>
                  )}
                  <button
                    disabled={
                      !newName.trim() ||
                      newPhone.length !== 10 ||
                      createCustomerLoading
                    }
                    onClick={handleCreateCustomer}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {createCustomerLoading
                      ? "Creating..."
                      : "Create Customer"}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-between">
            <button
              onClick={() => setStep(2)}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-6 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-700"
            >
              Back
            </button>
            <button
              disabled={!selectedCustomer}
              onClick={() => setStep(4)}
              className="rounded-lg bg-emerald-600 px-6 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Step 4: Payment */}
      {/* ------------------------------------------------------------------- */}
      {step === 4 && (
        <div className="space-y-6">
          <h2 className="text-lg font-semibold text-white">Payment Details</h2>

          <div className="space-y-3">
            {PAYMENT_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex items-center gap-3 rounded-xl border p-4 cursor-pointer transition-all ${
                  paymentMethod === opt.value
                    ? "border-emerald-500 bg-emerald-500/10"
                    : "border-zinc-700 bg-zinc-800/50 hover:border-zinc-600"
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value={opt.value}
                  checked={paymentMethod === opt.value}
                  onChange={() => setPaymentMethod(opt.value)}
                  className="accent-emerald-500"
                />
                <span className="text-sm text-white">{opt.label}</span>
              </label>
            ))}
          </div>

          {passPreview?.eligible && paymentMethod !== "FREE" && (
            <label
              className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-all ${
                payWithPass
                  ? "border-emerald-500 bg-emerald-500/10"
                  : "border-zinc-700 bg-zinc-800/50 hover:border-zinc-600"
              }`}
            >
              <input
                type="checkbox"
                checked={payWithPass}
                onChange={(e) => setPayWithPass(e.target.checked)}
                className="mt-0.5 accent-emerald-500"
              />
              <span className="text-sm">
                <span className="font-medium text-white">
                  Book with customer&apos;s pass
                </span>
                <span className="mt-0.5 block text-xs text-emerald-400">
                  {passPreview.passes
                    .map(
                      (sh) =>
                        `${sh.passName} (${(sh.coveredMinutes / 60)
                          .toFixed(1)
                          .replace(/\.0$/, "")}h)`,
                    )
                    .join(" + ")}
                  {passPreview.fullCoverage
                    ? " — fully covered, ₹0 to collect"
                    : ` — remainder ₹${passPreview.remainderAmount} via ${paymentMethod}`}
                </span>
                {payWithPass && (
                  <span className="mt-1 block text-[11px] text-zinc-500">
                    Coupons, custom amounts and advance splits don&apos;t
                    combine with a pass.
                  </span>
                )}
              </span>
            </label>
          )}

          {paymentMethod === "RAZORPAY" && (
            <input
              type="text"
              placeholder="Razorpay Payment ID"
              value={razorpayPaymentId}
              onChange={(e) => setRazorpayPaymentId(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          )}

          {/* Equipment rentals — picks scale by the booked slot count
              (same formula the post-create EquipmentEditor uses). The
              catalog is fetched from listEquipmentForBookingCreate and
              filtered to the chosen sport + category, so a Cricket
              booking sees cricket gear only. Hidden when no matching
              items exist OR while we're still fetching the catalog. */}
          {equipmentCatalog.length > 0 && (
            <div className="rounded-xl border border-zinc-700 bg-zinc-800/40 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-white">
                  Rental equipment
                </h3>
                <span className="text-[11px] text-zinc-500">
                  {selectedSlotCount > 0
                    ? `${selectedSlotCount} × slot rate`
                    : "Pick slots first"}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500">
                Quantity × per-slot price × number of slots. Cost
                folds into the booking total below.
              </p>
              <div className="divide-y divide-zinc-800">
                {equipmentCatalog.map((item) => {
                  const qty = selectedEquipment[item.id] ?? 0;
                  const pricePerSlotRupees = Math.round(
                    item.pricePerUnitPaise / 100,
                  );
                  const rowTotalRupees =
                    qty > 0
                      ? Math.round(
                          (item.pricePerUnitPaise *
                            qty *
                            Math.max(1, selectedSlotCount)) /
                            100,
                        )
                      : 0;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-3 py-2"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-white truncate">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {formatPrice(pricePerSlotRupees)} / slot
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedEquipment((prev) => {
                              const next = { ...prev };
                              const nextQty = (next[item.id] ?? 0) - 1;
                              if (nextQty <= 0) delete next[item.id];
                              else next[item.id] = nextQty;
                              return next;
                            })
                          }
                          disabled={qty <= 0}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-sm text-zinc-300 hover:border-zinc-600 disabled:opacity-30 disabled:cursor-not-allowed"
                          aria-label={`Decrease ${item.name}`}
                        >
                          −
                        </button>
                        <span className="w-6 text-center text-sm text-white">
                          {qty}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedEquipment((prev) => ({
                              ...prev,
                              [item.id]: (prev[item.id] ?? 0) + 1,
                            }))
                          }
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-sm text-zinc-300 hover:border-zinc-600"
                          aria-label={`Increase ${item.name}`}
                        >
                          +
                        </button>
                      </div>
                      <div className="w-20 text-right text-xs text-zinc-400">
                        {qty > 0 ? formatPrice(rowTotalRupees) : ""}
                      </div>
                    </div>
                  );
                })}
              </div>
              {equipmentTotalRupees > 0 && (
                <div className="flex items-center justify-between border-t border-zinc-800 pt-2 text-sm">
                  <span className="text-zinc-400">Equipment subtotal</span>
                  <span className="font-semibold text-emerald-300">
                    {formatPrice(equipmentTotalRupees)}
                  </span>
                </div>
              )}
            </div>
          )}
          {equipmentLoading && equipmentCatalog.length === 0 && (
            <p className="text-xs text-zinc-500">Loading equipment catalog…</p>
          )}

          {/* Partial payment: admin records advance collected; remainder is
              owed at the venue. Not available on Free bookings. */}
          {paymentMethod !== "FREE" && (
            <div className="rounded-xl border border-zinc-700 bg-zinc-800/40 p-4 space-y-3">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPartial}
                  onChange={(e) => setIsPartial(e.target.checked)}
                  className="accent-amber-400 h-4 w-4"
                />
                <span className="text-sm font-medium text-white">
                  Partial payment — collect remainder at venue
                </span>
              </label>
              {isPartial && (() => {
                const parsed = parseInt(advanceAmountStr, 10);
                // 0 is valid — admin books and collects the whole thing at
                // the venue. Upper bound remains total - 1 (a full payment
                // isn't a partial).
                const valid = Number.isFinite(parsed) && parsed >= 0 && parsed < effectiveTotal;
                const remaining = valid ? effectiveTotal - parsed : 0;
                return (
                  <div className="space-y-2 pl-7">
                    <label className="block text-xs text-zinc-400">Advance paid</label>
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-zinc-400">₹</span>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(effectiveTotal - 1, 0)}
                        step={1}
                        placeholder={`e.g. ${Math.ceil(effectiveTotal / 2)}`}
                        value={advanceAmountStr}
                        onChange={(e) => setAdvanceAmountStr(e.target.value)}
                        className="w-32 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:border-amber-400 focus:outline-none"
                      />
                      <span className="text-xs text-zinc-500">via</span>
                      <select
                        value={advanceMethod}
                        onChange={(e) =>
                          setAdvanceMethod(e.target.value as "CASH" | "UPI_QR")
                        }
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                      >
                        <option value="CASH">Cash</option>
                        <option value="UPI_QR">Static QR</option>
                      </select>
                    </div>
                    {advanceAmountStr && !valid && (
                      <p className="text-xs text-red-400">
                        Advance must be between ₹0 and {formatPrice(effectiveTotal - 1)}
                      </p>
                    )}
                    {valid && (
                      <p className="text-xs text-amber-300">
                        Remaining at venue: <span className="font-semibold">{formatPrice(remaining)}</span>
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Pickleball launch coupon — visible only when the active
              promo helper returns non-null AND we're booking
              pickleball AND payment isn't FREE. Disabling the coupon
              in /admin/coupons makes pickleballPromo null on the next
              page render, which removes this block with zero extra
              wiring. Box ticked locks the custom-amount input below
              because action rejects coupon + customTotal together. */}
          {showCouponBox && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
              <label className="block text-sm font-medium text-white">
                Apply a coupon
              </label>
              <select
                value={selectedCouponCode}
                onChange={(e) => setSelectedCouponCode(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="">No coupon</option>
                {couponOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} —{" "}
                    {c.type === "PERCENTAGE"
                      ? `${c.value / 100}% off${c.maxDiscount !== null ? ` (max ${formatPrice(c.maxDiscount)})` : ""}`
                      : c.type === "TARGET_PRICE"
                        ? `${formatPrice(c.value)}/slot`
                        : `${formatPrice(c.value)} off`}
                    {c.autoApply ? " · auto-apply" : ""}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-zinc-400">
                Coupons valid for this sport. The server re-checks every rule
                (window, usage caps, user eligibility) when the booking is
                created. Mutually exclusive with a custom amount.
              </p>
              {selectedCoupon && couponBlockedReason && (
                <p className="mt-1 text-xs text-amber-400">
                  {couponBlockedReason}
                </p>
              )}
              {selectedCoupon && couponDiscount > 0 && (
                <p className="text-xs text-emerald-300">
                  Saves {formatPrice(couponDiscount)} —{" "}
                  <span className="line-through text-zinc-500">
                    {formatPrice(totalPrice)}
                  </span>{" "}
                  <span className="font-semibold">
                    {formatPrice(effectiveTotal)}
                  </span>
                </p>
              )}
              {selectedCoupon?.restrictedNote ? (
                <p className="text-[11px] text-amber-300">
                  {selectedCoupon.restrictedNote} — the server may reject it for
                  this customer.
                </p>
              ) : null}
              {selectedCoupon?.description ? (
                <p className="text-[11px] text-zinc-500">
                  {selectedCoupon.description}
                </p>
              ) : null}
            </div>
          )}

          {/* Total amount — always visible, always editable for any
              non-FREE payment method. Defaults to the slot-sum so the
              admin can hit Continue without typing if no negotiation
              applies. Replacing the value carries through every
              downstream check (partial-advance validation, review
              summary, submit payload). The original slot-sum is
              preserved server-side on Booking.originalAmount for audit
              whenever the typed value differs. */}
          <div className="rounded-xl border border-zinc-700 bg-zinc-800/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-white">
                Total amount
              </label>
              {paymentMethod === "FREE" ? (
                <span className="text-[11px] text-zinc-500">
                  Locked at ₹0 for FREE bookings
                </span>
              ) : !!selectedCouponCode ? (
                <span className="text-[11px] text-emerald-400">
                  Locked while coupon is applied
                </span>
              ) : (
                <span className="text-[11px] text-zinc-500">
                  Slot-sum: {formatPrice(totalPrice)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm text-zinc-400">₹</span>
              <input
                type="number"
                min={paymentMethod === "FREE" ? 0 : 1}
                step={1}
                placeholder={String(paymentMethod === "FREE" ? 0 : totalPrice)}
                value={
                  paymentMethod === "FREE"
                    ? "0"
                    : !!selectedCouponCode
                      ? String(effectiveTotal)
                      : customAmountStr
                }
                onChange={(e) => setCustomAmountStr(e.target.value)}
                disabled={paymentMethod === "FREE" || !!selectedCouponCode}
                className="w-40 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:border-emerald-400 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              />
              {paymentMethod !== "FREE" && !!!selectedCouponCode && customAmountOverride && (
                <span
                  className={`text-xs ${
                    parsedCustom < totalPrice
                      ? "text-amber-300"
                      : "text-emerald-300"
                  }`}
                >
                  {parsedCustom < totalPrice
                    ? `Discount: ${formatPrice(totalPrice - parsedCustom)}`
                    : `Markup: ${formatPrice(parsedCustom - totalPrice)}`}
                </span>
              )}
            </div>
            {paymentMethod !== "FREE" &&
              !!!selectedCouponCode &&
              customAmountStr.trim().length > 0 &&
              !customAmountValid && (
                <p className="text-xs text-red-400">
                  Enter a positive whole number.
                </p>
              )}
            {paymentMethod !== "FREE" && !!!selectedCouponCode && (
              <p className="text-[11px] text-zinc-500">
                Leave blank to use the slot-sum, or type any amount the
                customer actually paid through this channel (incl.
                Razorpay refs that landed off-system).
              </p>
            )}
            {paymentMethod !== "FREE" && !!selectedCouponCode && (
              <p className="text-[11px] text-zinc-500">
                Untick the coupon above to set a custom amount.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-zinc-700 bg-zinc-800/50 p-3 flex items-center justify-between">
            <span className="text-sm text-zinc-400">Total Amount</span>
            <div className="text-right">
              <div className="text-lg font-bold text-emerald-400">
                {paymentMethod === "FREE"
                  ? "\u20B90"
                  : formatPrice(effectiveTotal)}
              </div>
              {paymentMethod !== "FREE" &&
                (couponDiscount > 0 || customAmountOverride) && (
                  <div className="text-[11px] text-zinc-500 line-through">
                    {formatPrice(totalPrice)}
                  </div>
                )}
            </div>
          </div>

          <textarea
            placeholder="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm text-white placeholder-zinc-500 focus:border-emerald-500 focus:outline-none resize-none"
          />

          <div className="flex justify-between">
            <button
              onClick={() => setStep(3)}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-6 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-700"
            >
              Back
            </button>
            <button
              onClick={() => setStep(5)}
              className="rounded-lg bg-emerald-600 px-6 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Step 5: Review */}
      {/* ------------------------------------------------------------------- */}
      {step === 5 && (
        <div className="space-y-6">
          <h2 className="text-lg font-semibold text-white">Review Booking</h2>

          <div className="rounded-xl border border-zinc-700 bg-zinc-800/50 divide-y divide-zinc-700">
            {/* Sport & Court */}
            <div className="p-4">
              <p className="text-xs text-zinc-500 uppercase tracking-wide">
                Court
              </p>
              <p className="text-sm font-medium text-white mt-1">
                {selectedSport && SPORT_EMOJIS[selectedSport]}{" "}
                {selectedConfig
                  ? `${SPORT_INFO[selectedConfig.sport].name} \u2014 ${selectedConfig.label}`
                  : ""}
              </p>
              <p className="text-xs text-zinc-400">
                {selectedConfig
                  ? `${SIZE_INFO[selectedConfig.size].name} \u00B7 ${selectedConfig.widthFt}ft \u00D7 ${selectedConfig.lengthFt}ft`
                  : ""}
              </p>
            </div>

            {/* Date & Slots */}
            <div className="p-4">
              <p className="text-xs text-zinc-500 uppercase tracking-wide">
                Date & Slots
              </p>
              <p className="text-sm font-medium text-white mt-1">{date}</p>
              <p className="text-xs text-zinc-400 mt-0.5">
                {isBowlingConfig
                  ? selectedBowlingSlots
                      .slice()
                      .sort(
                        (a, b) =>
                          a.hour * 60 + a.minute - (b.hour * 60 + b.minute),
                      )
                      .map(
                        (s) =>
                          `${formatHourMinuteCompact(s.hour * 60 + s.minute)} - ${formatHourMinuteCompact(s.hour * 60 + s.minute + 30)}`,
                      )
                      .join(", ")
                  : formatHoursAsRanges(
                      [...selectedHours].sort((a, b) => a - b),
                    )}
              </p>
            </div>

            {/* Customer */}
            <div className="p-4">
              <p className="text-xs text-zinc-500 uppercase tracking-wide">
                Customer
              </p>
              <p className="text-sm font-medium text-white mt-1">
                {selectedCustomer?.name}
              </p>
              <p className="text-xs text-zinc-400">
                {selectedCustomer?.phone}
                {selectedCustomer?.email
                  ? ` \u00B7 ${selectedCustomer.email}`
                  : ""}
              </p>
            </div>

            {/* Payment */}
            <div className="p-4">
              <p className="text-xs text-zinc-500 uppercase tracking-wide">
                Payment
              </p>
              <p className="text-sm font-medium text-white mt-1">
                {(() => {
                  const partialValid = (() => {
                    const p = parseInt(advanceAmountStr, 10);
                    return isPartial && Number.isFinite(p) && p >= 0 && p < effectiveTotal;
                  })();
                  const shownMethod = partialValid ? advanceMethod : paymentMethod;
                  const label = PAYMENT_OPTIONS.find((o) => o.value === shownMethod)?.label;
                  return (
                    <>
                      {label}
                      {partialValid && " \u00B7 Partial"}
                      {couponDiscount > 0 &&
                        paymentMethod !== "FREE" &&
                        ` \u00B7 ${pickleballPromo?.code ?? "Coupon"}`}
                      {!couponDiscount &&
                        customAmountOverride &&
                        paymentMethod !== "FREE" &&
                        " \u00B7 Negotiated"}
                    </>
                  );
                })()}
              </p>
              {paymentMethod === "RAZORPAY" && razorpayPaymentId && (
                <p className="text-xs text-zinc-400">
                  ID: {razorpayPaymentId}
                </p>
              )}
              <p className="text-lg font-bold text-emerald-400 mt-1">
                {paymentMethod === "FREE"
                  ? "\u20B90"
                  : formatPrice(effectiveTotal)}
              </p>
              {paymentMethod !== "FREE" && couponDiscount > 0 && (
                <p className="text-[11px] text-emerald-300">
                  Coupon{" "}
                  <span className="font-semibold">
                    {pickleballPromo?.code}
                  </span>{" "}
                  applied: \u2212{formatPrice(couponDiscount)}{" "}
                  <span className="text-zinc-500">
                    (slot-sum {formatPrice(totalPrice)})
                  </span>
                </p>
              )}
              {!couponDiscount &&
                customAmountOverride &&
                paymentMethod !== "FREE" && (
                  <p className="text-[11px] text-zinc-500">
                    Slot-sum:{" "}
                    <span className="line-through">
                      {formatPrice(totalPrice)}
                    </span>
                  </p>
                )}
              {isPartial && advanceAmountStr && (() => {
                const parsed = parseInt(advanceAmountStr, 10);
                if (!Number.isFinite(parsed) || parsed < 0 || parsed >= effectiveTotal) return null;
                const remaining = effectiveTotal - parsed;
                return (
                  <div className="mt-2 space-y-0.5 text-xs">
                    <p className="text-emerald-300">Advance collected: <span className="font-semibold">{formatPrice(parsed)}</span></p>
                    <p className="text-amber-300">Due at venue: <span className="font-semibold">{formatPrice(remaining)}</span></p>
                  </div>
                );
              })()}
            </div>

            {/* Equipment */}
            {Object.values(selectedEquipment).some((q) => q > 0) && (
              <div className="p-4">
                <p className="text-xs text-zinc-500 uppercase tracking-wide">
                  Equipment
                </p>
                <ul className="mt-1 space-y-0.5 text-sm text-zinc-300">
                  {Object.entries(selectedEquipment)
                    .filter(([, q]) => q > 0)
                    .map(([id, qty]) => {
                      const item = equipmentCatalog.find((r) => r.id === id);
                      if (!item) return null;
                      const rowTotal = Math.round(
                        (item.pricePerUnitPaise *
                          qty *
                          Math.max(1, selectedSlotCount)) /
                          100,
                      );
                      return (
                        <li
                          key={id}
                          className="flex items-center justify-between"
                        >
                          <span>
                            {item.name}{" "}
                            <span className="text-zinc-500">× {qty}</span>
                          </span>
                          <span className="text-zinc-400">
                            {formatPrice(rowTotal)}
                          </span>
                        </li>
                      );
                    })}
                </ul>
                {equipmentTotalRupees > 0 && (
                  <p className="mt-1 text-xs text-emerald-300">
                    Equipment total:{" "}
                    <span className="font-semibold">
                      {formatPrice(equipmentTotalRupees)}
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* Note */}
            {note.trim() && (
              <div className="p-4">
                <p className="text-xs text-zinc-500 uppercase tracking-wide">
                  Note
                </p>
                <p className="text-sm text-zinc-300 mt-1">{note}</p>
              </div>
            )}
          </div>

          {submitError && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3">
              <p className="text-sm text-red-400">{submitError}</p>
            </div>
          )}

          <div className="flex justify-between">
            <button
              onClick={() => setStep(4)}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-6 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-zinc-700"
            >
              Back
            </button>
            <button
              disabled={submitting}
              onClick={handleSubmit}
              className="rounded-lg bg-emerald-600 px-6 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? "Creating..." : "Create Booking"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
