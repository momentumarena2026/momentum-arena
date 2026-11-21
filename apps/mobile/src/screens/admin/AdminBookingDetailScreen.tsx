import { useMemo, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { useHeaderHeight } from "@react-navigation/elements";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  IndianRupee,
  Pencil,
  Phone,
  Receipt,
  RotateCcw,
  Smartphone,
  Ticket,
  Trophy,
  UserX,
  XCircle,
} from "lucide-react-native";
import { Screen } from "../../components/ui/Screen";
import { Text } from "../../components/ui/Text";
import { Skeleton } from "../../components/ui/Skeleton";
import { AdminEquipmentEditor } from "../../components/admin/AdminEquipmentEditor";
import { colors, radius, spacing } from "../../theme";
import {
  adminBookingsApi,
  type AdminBookingDetail,
  AdminApiError,
  venueAmountStillDue,
} from "../../lib/admin-bookings";
import {
  formatDateLong,
  formatHoursAsRanges,
  formatRupees,
  sportLabel,
} from "../../lib/format";
import {
  getRecentDatesIST,
  getTodayIST,
  shortDayLabelIST,
} from "../../lib/ist-date";
import type { AdminBookingsStackParamList } from "../../navigation/types";

type Rt = RouteProp<AdminBookingsStackParamList, "AdminBookingDetail">;
type Nav = NativeStackNavigationProp<
  AdminBookingsStackParamList,
  "AdminBookingDetail"
>;

const PAYMENT_STATUS_COLOR: Record<string, string> = {
  PENDING: colors.yellow400,
  PARTIAL: colors.yellow400,
  COMPLETED: colors.emerald400,
  REFUNDED: "#60a5fa",
  FAILED: colors.destructive,
};

const PAYMENT_METHOD_ICONS: Record<string, typeof CreditCard> = {
  RAZORPAY: CreditCard,
  PHONEPE: Smartphone,
  UPI_QR: Banknote,
  CASH: Banknote,
  FREE: Banknote,
};

/** "1h" / "1.5h" — the pass module's hour rendering, matching web. */
function hoursLabel(minutes: number): string {
  return `${(minutes / 60).toFixed(1).replace(/\.0$/, "")}h`;
}

export function AdminBookingDetailScreen() {
  const { params } = useRoute<Rt>();
  const navigation = useNavigation<Nav>();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["admin-booking", params.bookingId],
    queryFn: () => adminBookingsApi.detail(params.bookingId),
    refetchOnWindowFocus: false,
  });

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["admin-booking", params.bookingId] });
    void qc.invalidateQueries({ queryKey: ["admin-bookings"] });
  }

  const confirmUpi = useMutation({
    mutationFn: () => adminBookingsApi.confirmUpi(params.bookingId),
    onSuccess: () => {
      invalidate();
      Alert.alert("Confirmed", "Payment marked as verified.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't confirm",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  const confirmCash = useMutation({
    mutationFn: () => adminBookingsApi.confirmCash(params.bookingId),
    onSuccess: () => {
      invalidate();
      Alert.alert("Confirmed", "Cash payment recorded.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't confirm",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  // Generic "force confirm" — flips PENDING → CONFIRMED regardless
  // of payment state. Used as the escape hatch when the regular
  // confirm-cash / confirm-upi buttons aren't applicable (payment
  // already COMPLETED via some other path, partial-payment
  // remainder collected without confirming the advance, etc.).
  const confirmBooking = useMutation({
    mutationFn: () => adminBookingsApi.confirm(params.bookingId),
    onSuccess: () => {
      invalidate();
      Alert.alert("Confirmed", "Booking marked as confirmed.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't confirm",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  const cancel = useMutation({
    mutationFn: (reason: string) =>
      adminBookingsApi.cancel(params.bookingId, reason),
    onSuccess: () => {
      invalidate();
      Alert.alert("Cancelled", "Booking cancelled. Customer notified.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't cancel",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  const [collectModal, setCollectModal] = useState<{
    open: boolean;
    cash: string;
    upi: string;
    discount: string;
    /** IST day the money arrived, "YYYY-MM-DD". Defaults to today. */
    receivedAt: string;
  }>({
    open: false,
    cash: "",
    upi: "",
    discount: "",
    receivedAt: getTodayIST(),
  });

  // Two weeks of back-dating, newest first. Chips rather than a date
  // picker: a picker needs a native module and so a store build, and
  // this had to ship over the air. A fortnight covers "yesterday's
  // cash" and "we forgot last week" without a keyboard.
  //
  // Rebuilt when the card opens, not on every render. Each label costs
  // three Intl.DateTimeFormat constructions and this card re-renders on
  // every keystroke in the amount fields — forty-odd formatters per
  // character typed, on the counter phone. Keyed on `open` rather than
  // built once, so a screen left open across IST midnight still offers
  // the right "Today" the next time someone collects.
  const receivedDays = useMemo(
    () =>
      getRecentDatesIST(14).map((day) => ({
        day,
        label: shortDayLabelIST(day),
      })),
    [collectModal.open],
  );

  // Refs for the auto-scroll-to-collect-form UX. The collect form
  // mounts way down the page (after the action button stack), so on
  // tap we (1) open it, (2) wait for the View to onLayout so we know
  // its Y position, (3) scroll the ScrollView there, and (4) focus
  // the Cash input so the keyboard pops up immediately. Without this
  // the user just sees the action button "do nothing" because the
  // form is below the fold.
  const scrollRef = useRef<ScrollView>(null);
  const collectCashInputRef = useRef<TextInput>(null);
  // Set true the moment the user taps "Mark X collected"; cleared
  // by the collect card's onLayout once it has run the scroll. Using
  // a ref (not state) so toggling it doesn't trigger an extra render.
  const shouldScrollToCollectRef = useRef(false);
  // Same story for the extend form: it mounts after the action-button
  // stack, so "+30 min later" opened a form the user never saw and the
  // button read as broken. The collect flow already solved this; extend
  // was left behind.
  const shouldScrollToExtendRef = useRef(false);
  // Native-stack header height — the keyboard-avoiding offset so the
  // collect form lifts to exactly above the keyboard, not under the header.
  const headerHeight = useHeaderHeight();

  function openCollectModal(initial: {
    cash: string;
    upi: string;
    discount: string;
  }) {
    shouldScrollToCollectRef.current = true;
    // Always reopens on today. A date is a per-collection answer, and
    // inheriting the last one is how yesterday's back-date silently
    // becomes today's.
    setCollectModal({ open: true, ...initial, receivedAt: getTodayIST() });
  }

  const markCollected = useMutation({
    mutationFn: (vars: {
      cash: number;
      upi: number;
      discount: number;
      receivedAt: string;
    }) =>
      adminBookingsApi.markCollected(
        params.bookingId,
        vars.cash,
        vars.upi,
        vars.discount,
        vars.receivedAt,
      ),
    onSuccess: (_data, vars) => {
      invalidate();
      setCollectModal({
        open: false,
        cash: "",
        upi: "",
        discount: "",
        receivedAt: getTodayIST(),
      });
      Alert.alert(
        "Collected",
        vars.receivedAt === getTodayIST()
          ? "Remainder marked as collected at venue."
          : `Recorded as collected on ${shortDayLabelIST(vars.receivedAt)}.`,
      );
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't save",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  // ─── Edit-split inline form state (when remainder already collected) ──
  const [editSplitOpen, setEditSplitOpen] = useState(false);
  const [editSplitCash, setEditSplitCash] = useState("");
  const [editSplitUpi, setEditSplitUpi] = useState("");
  const [editSplitDiscount, setEditSplitDiscount] = useState("");

  const editSplit = useMutation({
    mutationFn: (vars: { cash: number; upi: number; discount: number }) =>
      adminBookingsApi.editSplit(
        params.bookingId,
        vars.cash,
        vars.upi,
        vars.discount,
      ),
    onSuccess: () => {
      invalidate();
      setEditSplitOpen(false);
      Alert.alert("Updated", "Split saved.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't save",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  // ─── Refund inline form state ────────────────────────────────────────
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [refundType, setRefundType] = useState<"full" | "partial">("full");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState<
    "ORIGINAL" | "CASH" | "UPI" | "BANK_TRANSFER"
  >("ORIGINAL");

  const refund = useMutation({
    mutationFn: () =>
      adminBookingsApi.refund(params.bookingId, {
        reason: refundReason.trim(),
        refundMethod,
        refundAmount:
          refundType === "partial" && refundAmount
            ? Math.trunc(parseFloat(refundAmount))
            : undefined,
      }),
    onSuccess: () => {
      invalidate();
      setRefundOpen(false);
      setRefundReason("");
      Alert.alert("Refunded", "Booking refunded and cancelled.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't refund",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  // ─── Mark Completed / Absent (terminal closeouts) ─────────────────────
  const markCompleted = useMutation({
    mutationFn: () => adminBookingsApi.markCompleted(params.bookingId),
    onSuccess: () => {
      invalidate();
      Alert.alert("Marked completed", "Booking closed out. Advance retained as earnings.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't mark completed",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  const markAbsent = useMutation({
    mutationFn: () => adminBookingsApi.markAbsent(params.bookingId),
    onSuccess: () => {
      invalidate();
      Alert.alert("Marked absent", "Customer recorded as no-show. Advance kept as earnings.");
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't mark absent",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  // Light confirmation since both transitions are terminal. Wraps
  // the mutation in a native Alert.alert with destructive styling on
  // the action button.
  function confirmAndMarkCompleted() {
    Alert.alert(
      "Mark this booking as COMPLETED?",
      "The advance the customer paid stays in your earnings. Any uncollected remainder is forfeit.",
      [
        { text: "Back", style: "cancel" },
        { text: "Mark Completed", onPress: () => markCompleted.mutate() },
      ],
    );
  }
  function confirmAndMarkAbsent() {
    Alert.alert(
      "Mark this booking as ABSENT?",
      "Customer no-show. The advance stays in your earnings; any uncollected remainder is forfeit.",
      [
        { text: "Back", style: "cancel" },
        {
          text: "Mark Absent",
          style: "destructive",
          onPress: () => markAbsent.mutate(),
        },
      ],
    );
  }

  // ─── Quick +30 min extension state ───────────────────────────────────
  // One state object covering "which direction is open + what's in the
  // price input." Null when the form is closed. We optimistically open
  // it with an empty price string, then async-fetch the suggested price
  // (half the adjacent slot's rate) and patch it in. The admin can edit
  // before tapping Apply.
  const [extendOpen, setExtendOpen] = useState<{
    direction: "before" | "after";
    price: string;
    /** Take the 30 min from the booking's pass instead of charging. */
    usePass: boolean;
  } | null>(null);

  const extend = useMutation({
    mutationFn: (vars: {
      direction: "before" | "after";
      price: number;
      payWithPassId?: string;
    }) => adminBookingsApi.extend(params.bookingId, vars),
    onSuccess: (res) => {
      invalidate();
      setExtendOpen(null);
      Alert.alert(
        "Extended",
        `Added 30-min slot at ${res.newSlot.label}.`,
      );
    },
    onError: (err) =>
      Alert.alert(
        "Couldn't extend",
        err instanceof AdminApiError ? err.message : "Try again.",
      ),
  });

  async function openExtend(direction: "before" | "after") {
    shouldScrollToExtendRef.current = true;
    setExtendOpen({ direction, price: "", usePass: false });
    try {
      const r = await adminBookingsApi.suggestedExtendPrice(
        params.bookingId,
        direction,
      );
      // Only patch in the suggestion if the user hasn't switched
      // direction or started typing while the request was in flight.
      setExtendOpen((prev) =>
        prev && prev.direction === direction && prev.price === ""
          ? { ...prev, price: String(r.suggestedPrice) }
          : prev,
      );
    } catch {
      setExtendOpen((prev) =>
        prev && prev.direction === direction && prev.price === ""
          ? { ...prev, price: "0" }
          : prev,
      );
    }
  }

  if (query.isLoading) {
    return <DetailSkeleton />;
  }

  if (query.isError || !query.data) {
    return (
      <Screen>
        <View style={styles.center}>
          <Text variant="body" color={colors.destructive}>
            Couldn't load this booking.
          </Text>
          <Pressable
            onPress={() => void query.refetch()}
            style={[styles.actionBtn, styles.actionBtnNeutral]}
          >
            <Text variant="small" color={colors.zinc300} weight="600">
              Retry
            </Text>
          </Pressable>
        </View>
      </Screen>
    );
  }

  const booking = query.data.booking;
  const isPending = booking.status === "PENDING";
  const isConfirmed = booking.status === "CONFIRMED";
  const payment = booking.payment;
  // The detail endpoint returns the full courtConfig row, but the
  // shared type only declares the display fields — read the two
  // bowling-machine signals (older rows still carry 60) off a
  // narrowed view.
  const court = booking.courtConfig as typeof booking.courtConfig & {
    category?: string | null;
    slotDurationMinutes?: number;
  };
  const isBowlingCourt =
    court.category === "BOWLING_MACHINE" || court.slotDurationMinutes === 30;
  const banner = BANNER[booking.status] ?? BANNER.CANCELLED;

  const canConfirmUpi =
    isPending &&
    payment?.method === "UPI_QR" &&
    payment.status === "PENDING";
  const canConfirmCash =
    isPending && payment?.method === "CASH" && payment.status === "PENDING";
  // Generic "force confirm" — only shown when the booking is PENDING
  // AND neither payment-specific button applies (e.g. payment already
  // COMPLETED via some out-of-band path while the booking row is
  // stuck on PENDING). Avoids two adjacent confirm buttons.
  const canConfirmBooking = isPending && !canConfirmUpi && !canConfirmCash;
  const canCancel = isPending || isConfirmed;
  // Same liveness gate as cancel — extending a cancelled/refunded
  // booking would make no operational sense.
  const canExtend = isPending || isConfirmed;
  // Post-session closeouts — terminal. Advance becomes earnings;
  // remainder forfeit.
  const canCloseOut = isConfirmed;
  // Edit Slots now renders a 30-min grid for bowling courts, so it
  // covers both granularities.
  const canEditSlots = isConfirmed;
  // Same gate as the web: editing is allowed on any confirmed booking
  // — gateway-paid customer bookings are now editable too. The action
  // surfaces a refund-due / collect-extra pill when totals diverge.
  // Bowling courts stay excluded (as on the web): this surface is
  // court-swap + hour-granular, and there is only one bowling court —
  // Edit Slots is the half-hour path.
  const canEditBooking = isConfirmed && !isBowlingCourt;
  // Edit-payment is the escape hatch for stuck states — admin can
  // change method, status, total, advance, gateway IDs on any non-
  // cancelled booking that has a payment row.
  const canEditPayment = booking.status !== "CANCELLED" && payment !== null;
  const canRefund =
    isConfirmed && payment?.status === "COMPLETED" && payment.method !== "FREE";
  const venueDue = venueAmountStillDue(booking.totalAmount, payment);
  const canMarkCollected = venueDue > 0;
  // Edit-split is only meaningful AFTER the venue remainder has been
  // collected (the partial block flips to "Paid in Full") and there's
  // an actual venue-side total to redistribute.
  // Derived from what is actually still owed, not from
  // Payment.remainingAmount. A status correction on a settled booking
  // used to re-open that column while the collected legs stayed put,
  // which hid this control on exactly the bookings that needed it.
  const partialCollected = !!payment?.isPartialPayment && venueDue <= 0;
  const venueTotal = payment
    ? Math.max(booking.totalAmount - (payment.advanceAmount ?? 0), 0)
    : 0;
  const canEditSplit = partialCollected && venueTotal > 0;
  const refundDue =
    payment &&
    !payment.isPartialPayment &&
    payment.status === "COMPLETED" &&
    payment.amount > booking.totalAmount
      ? payment.amount - booking.totalAmount
      : 0;

  function onCancelTap() {
    Alert.prompt(
      "Cancel booking",
      "Reason for cancellation (will appear on the audit log).",
      [
        { text: "Back", style: "cancel" },
        {
          text: "Cancel booking",
          style: "destructive",
          onPress: (reason?: string) => {
            if (!reason || !reason.trim()) {
              Alert.alert("Reason required", "Please enter a cancellation reason.");
              return;
            }
            cancel.mutate(reason.trim());
          },
        },
      ],
      "plain-text",
    );
  }

  function onMarkCollectedSubmit() {
    const cash = Math.trunc(parseFloat(collectModal.cash) || 0);
    const upi = Math.trunc(parseFloat(collectModal.upi) || 0);
    const discount = Math.trunc(parseFloat(collectModal.discount) || 0);
    if (cash < 0 || upi < 0 || discount < 0) {
      Alert.alert("Invalid", "Amounts cannot be negative.");
      return;
    }
    // Less than the full amount is a PART payment, not an error: the
    // customer settles most of it now and promises the rest in a few
    // days. The balance stays owed at the venue and the booking keeps
    // showing under Cash Due, which is exactly what the server does with
    // it. Only MORE than is owed is wrong — that is an overpayment, and
    // there is nothing sensible to do with the excess.
    if (cash + upi + discount > venueDue) {
      Alert.alert(
        "More than is owed",
        `Cash + UPI + Discount can't exceed ₹${venueDue}. Currently ₹${cash + upi + discount}.`,
      );
      return;
    }
    if (cash + upi <= 0) {
      Alert.alert(
        "Collection required",
        "Enter at least one of Cash or UPI. A 100% discount is a refund, not a collection.",
      );
      return;
    }
    const receivedAt = collectModal.receivedAt;
    const backdated = receivedAt !== getTodayIST();
    const stillDue = venueDue - (cash + upi + discount);
    if (stillDue > 0) {
      Alert.alert(
        "Collect part now?",
        `Taking ${formatRupees(cash + upi + discount)} now. ` +
          `${formatRupees(stillDue)} stays due at the venue.` +
          (backdated ? `\n\nDated ${shortDayLabelIST(receivedAt)}.` : ""),
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Collect",
            onPress: () =>
              markCollected.mutate({ cash, upi, discount, receivedAt }),
          },
        ],
      );
      return;
    }
    // A back-date books the money into a day that is already closed on
    // every report, so it gets a confirmation of its own rather than
    // going through on one tap.
    if (backdated) {
      Alert.alert(
        `Collected on ${shortDayLabelIST(receivedAt)}?`,
        `${formatRupees(cash + upi + discount)} will count as taken on ` +
          `${shortDayLabelIST(receivedAt)}, not today.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Confirm",
            onPress: () =>
              markCollected.mutate({ cash, upi, discount, receivedAt }),
          },
        ],
      );
      return;
    }
    markCollected.mutate({ cash, upi, discount, receivedAt });
  }

  return (
    <Screen
      padded={false}
      avoidKeyboard
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        {/* Status banner */}
        <View
          style={[
            styles.statusBanner,
            { borderColor: banner.border, backgroundColor: banner.bg },
          ]}
        >
          <View style={[styles.statusDot, { backgroundColor: banner.tone }]} />
          <Text variant="bodyStrong" color={banner.tone}>
            {banner.label}
          </Text>
        </View>

        {/* Customer */}
        <SectionCard icon={<Phone size={14} color={colors.zinc500} />} title="Customer">
          <KV label="Name" value={booking.user.name || "—"} />
          <KV label="Phone" value={booking.user.phone || "—"} mono />
          {booking.user.email ? (
            <KV label="Email" value={booking.user.email} />
          ) : null}
          {booking.platform !== "web" ? (
            <KV
              label="Booked from"
              value={
                booking.platform === "android"
                  ? "🤖 Android app"
                  : booking.platform === "ios"
                    ? "🍎 iOS app"
                    : "🌐 Web"
              }
            />
          ) : null}
        </SectionCard>

        {/* Booking Details */}
        <SectionCard
          icon={<CalendarDays size={14} color={colors.zinc500} />}
          title="Booking Details"
        >
          <KV
            label="Sport"
            value={`${sportEmoji(booking.courtConfig.sport)} ${sportLabel(
              booking.courtConfig.sport,
            )}`}
          />
          <KV label="Court" value={booking.courtConfig.label} />
          <KV label="Date" value={formatDateLong(booking.date)} />
          <KV
            label="Slots"
            value={
              booking.slots.length
                ? formatHoursAsRanges(booking.slots.map((s) => s.startHour))
                : "—"
            }
            mono
          />
          <KV
            label="Booking ID"
            value={booking.id.slice(-8)}
            mono
            mutedValue
          />
        </SectionCard>

        {/* Payment */}
        <SectionCard
          icon={<Receipt size={14} color={colors.zinc500} />}
          title="Payment"
        >
          {payment ? (
            <>
              <KV
                label="Method"
                value={methodLabel(payment.method)}
                rightIcon={(() => {
                  const Icon = PAYMENT_METHOD_ICONS[payment.method];
                  return Icon ? <Icon size={14} color={colors.zinc400} /> : null;
                })()}
              />
              <KV
                label="Status"
                value={payment.status}
                valueColor={PAYMENT_STATUS_COLOR[payment.status] ?? colors.zinc400}
                bold
              />
              {booking.status === "ABSENT" ? (
                // Absent bookings: the venue kept what the customer
                // already paid (advance for partial bookings; full
                // amount for fully-paid ones). Anything still owed
                // is forfeit. Replace the standard Amount line with
                // a retained-earnings figure + struck-through total
                // so admins read the closeout outcome at a glance.
                (() => {
                  const retained = payment.amount;
                  const forfeit = Math.max(
                    booking.totalAmount - retained,
                    0,
                  );
                  return (
                    <>
                      <KV
                        label="Advance retained"
                        value={formatRupees(retained)}
                        valueColor={colors.yellow400}
                        bold
                      />
                      <KV
                        label="Booking total"
                        value={formatRupees(booking.totalAmount)}
                        mutedValue
                        strike
                      />
                      {forfeit > 0 ? (
                        <KV
                          label="Remainder forfeit (no-show)"
                          value={formatRupees(forfeit)}
                          mutedValue
                        />
                      ) : null}
                      <Text
                        variant="tiny"
                        color={colors.yellow400}
                        style={{ marginTop: spacing["1"] }}
                      >
                        Customer no-show. Only the advance is counted
                        as earnings — remainder forfeit, not refunded.
                      </Text>
                    </>
                  );
                })()
              ) : (
                <>
                  <KV
                    label="Amount"
                    value={formatRupees(booking.totalAmount)}
                    bold
                  />
                  {booking.originalAmount &&
                  booking.originalAmount > booking.totalAmount ? (
                    <KV
                      label="Original"
                      value={formatRupees(booking.originalAmount)}
                      mutedValue
                      strike
                    />
                  ) : null}
                </>
              )}

              {/* Pass coverage — Payment.amount is only the money that
                  changed hands (₹0 for a fully covered booking, the
                  top-up remainder otherwise), so without this block the
                  screen reads as "₹0" with no explanation. */}
              {booking.passRedemption ? (
                <View style={styles.passBlock}>
                  <View style={styles.passHead}>
                    <Ticket size={14} color="#34d399" />
                    <Text variant="tiny" color="#34d399" style={styles.passHeadText}>
                      PAID WITH PASS
                    </Text>
                  </View>
                  <KV
                    label={booking.passRedemption.passName}
                    value={`${hoursLabel(booking.passRedemption.minutes)} · worth ${formatRupees(
                      booking.passRedemption.value,
                    )}`}
                    smallLabel
                  />
                  <KV
                    label="Settled by pass"
                    value={formatRupees(booking.passRedemption.coveredAmount)}
                    smallLabel
                  />
                </View>
              ) : null}

              {/* What's still collectable: equipment, or time added to a
                  pass booking that the pass didn't cover. */}
              {booking.owedAtVenue > 0 && !payment.isPartialPayment ? (
                <KV
                  label="Collect at venue"
                  value={formatRupees(booking.owedAtVenue)}
                  valueColor="#fbbf24"
                  bold
                />
              ) : null}

              {payment.isPartialPayment ? (
                <PartialBlock
                  advance={payment.advanceAmount ?? 0}
                  total={booking.totalAmount}
                  collected={venueDue <= 0}
                  remainderCash={payment.remainderCashAmount}
                  remainderUpi={payment.remainderUpiAmount}
                  remainderDiscount={payment.remainderDiscountAmount}
                  remainderMethod={payment.remainderMethod}
                  advanceMethod={payment.method}
                  originalTotal={originalBookingTotal(booking.editHistory)}
                  onCollect={() =>
                    openCollectModal({
                      cash: String(venueDue),
                      upi: "0",
                      discount: "0",
                    })
                  }
                />
              ) : null}

              {refundDue > 0 ? (
                <View style={styles.refundBlock}>
                  <View style={styles.refundHead}>
                    <Receipt size={14} color="#60a5fa" />
                    <Text variant="tiny" color="#60a5fa" style={styles.refundHeadText}>
                      BOOKING MODIFIED · REFUND DUE
                    </Text>
                  </View>
                  <KV
                    label="Captured"
                    value={formatRupees(payment.amount)}
                    smallLabel
                  />
                  <KV
                    label="New total"
                    value={formatRupees(booking.totalAmount)}
                    smallLabel
                  />
                  <KV
                    label="Refund"
                    value={formatRupees(refundDue)}
                    bold
                    valueColor="#93c5fd"
                    smallLabel
                  />
                  <Text variant="tiny" color={colors.zinc500} style={styles.refundHelp}>
                    Process via the {methodLabel(payment.method)} dashboard.
                  </Text>
                </View>
              ) : null}

              {payment.razorpayPaymentId ? (
                <KV
                  label="Razorpay ID"
                  value={payment.razorpayPaymentId}
                  mono
                  mutedValue
                />
              ) : null}
              {payment.utrNumber ? (
                <KV label="UTR" value={payment.utrNumber} mono mutedValue />
              ) : null}
            </>
          ) : (
            <Text variant="small" color={colors.zinc500}>
              No payment recorded.
            </Text>
          )}
        </SectionCard>

        {/* Equipment rentals — admin can add/remove rentals after the
            booking was created. Renders unconditionally so the empty-
            state message and the "Add equipment" affordance stay
            available regardless of sport/category. */}
        <AdminEquipmentEditor
          bookingId={booking.id}
          paymentAmountRupees={payment?.amount ?? null}
        />

        {/* Admin Actions */}
        <SectionCard
          icon={<Clock size={14} color={colors.zinc500} />}
          title="Admin Actions"
        >
          <View style={styles.actions}>
            {canConfirmUpi ? (
              <ActionButton
                label="Confirm UPI Payment"
                icon={<CheckCircle2 size={16} color={colors.emerald400} />}
                tone="success"
                loading={confirmUpi.isPending}
                onPress={() =>
                  Alert.alert(
                    "Confirm UPI?",
                    "Mark this booking as paid? Customer will be notified.",
                    [
                      { text: "Back", style: "cancel" },
                      { text: "Confirm", onPress: () => confirmUpi.mutate() },
                    ],
                  )
                }
              />
            ) : null}
            {canConfirmCash ? (
              <ActionButton
                label="Confirm Cash Payment"
                icon={<CheckCircle2 size={16} color={colors.emerald400} />}
                tone="success"
                loading={confirmCash.isPending}
                onPress={() =>
                  Alert.alert(
                    "Confirm cash?",
                    "Mark this booking as paid in cash? Customer will be notified.",
                    [
                      { text: "Back", style: "cancel" },
                      { text: "Confirm", onPress: () => confirmCash.mutate() },
                    ],
                  )
                }
              />
            ) : null}
            {canConfirmBooking ? (
              <ActionButton
                label="Confirm Booking"
                icon={<CheckCircle2 size={16} color={colors.emerald400} />}
                tone="success"
                loading={confirmBooking.isPending}
                onPress={() =>
                  Alert.alert(
                    "Confirm booking?",
                    "Force this booking to CONFIRMED. Use when the regular payment-confirm button doesn't apply. Customer will be notified.",
                    [
                      { text: "Back", style: "cancel" },
                      {
                        text: "Confirm",
                        onPress: () => confirmBooking.mutate(),
                      },
                    ],
                  )
                }
              />
            ) : null}
            {canMarkCollected ? (
              <ActionButton
                label={`Mark ${formatRupees(venueDue)} collected`}
                icon={<IndianRupee size={16} color={colors.yellow400} />}
                tone="warning"
                onPress={() =>
                  openCollectModal({
                    cash: String(venueDue),
                    upi: "0",
                    discount: "0",
                  })
                }
              />
            ) : null}
            {canEditSplit ? (
              <ActionButton
                label="Edit collected split"
                icon={<Pencil size={16} color={colors.zinc300} />}
                tone="neutral"
                onPress={() => {
                  setEditSplitCash(
                    String(payment?.remainderCashAmount ?? venueTotal),
                  );
                  setEditSplitUpi(String(payment?.remainderUpiAmount ?? 0));
                  setEditSplitDiscount(
                    String(payment?.remainderDiscountAmount ?? 0),
                  );
                  setEditSplitOpen(true);
                }}
              />
            ) : null}
            {canEditSlots ? (
              <ActionButton
                label="Edit Slots"
                icon={<Clock size={16} color="#60a5fa" />}
                tone="info"
                onPress={() =>
                  navigation.navigate("AdminEditSlots", {
                    bookingId: params.bookingId,
                  })
                }
              />
            ) : null}
            {canExtend ? (
              <>
                <ActionButton
                  label="+30 min earlier"
                  icon={<Clock size={16} color={colors.zinc300} />}
                  tone="neutral"
                  onPress={() => openExtend("before")}
                />
                <ActionButton
                  label="+30 min later"
                  icon={<Clock size={16} color={colors.zinc300} />}
                  tone="neutral"
                  onPress={() => openExtend("after")}
                />
              </>
            ) : null}
            {canEditBooking ? (
              <ActionButton
                label="Edit Booking"
                icon={<Pencil size={16} color={colors.yellow400} />}
                tone="warning"
                onPress={() =>
                  navigation.navigate("AdminEditBooking", {
                    bookingId: params.bookingId,
                  })
                }
              />
            ) : null}
            {canEditPayment ? (
              <ActionButton
                label="Edit Payment"
                icon={<CreditCard size={16} color="#c084fc" />}
                tone="info"
                onPress={() =>
                  navigation.navigate("AdminEditPayment", {
                    bookingId: params.bookingId,
                  })
                }
              />
            ) : null}
            {canCloseOut ? (
              <>
                <ActionButton
                  label="Mark Completed"
                  icon={<Trophy size={16} color={colors.emerald400} />}
                  tone="success"
                  loading={markCompleted.isPending}
                  onPress={confirmAndMarkCompleted}
                />
                <ActionButton
                  label="Mark Absent"
                  icon={<UserX size={16} color={colors.yellow400} />}
                  tone="warning"
                  loading={markAbsent.isPending}
                  onPress={confirmAndMarkAbsent}
                />
              </>
            ) : null}

            {canCancel ? (
              <ActionButton
                label="Cancel Booking"
                icon={<XCircle size={16} color={colors.destructive} />}
                tone="danger"
                loading={cancel.isPending}
                onPress={onCancelTap}
              />
            ) : null}
            {canRefund ? (
              <ActionButton
                label="Refund & Cancel"
                icon={<RotateCcw size={16} color={colors.destructive} />}
                tone="danger"
                onPress={() => {
                  setRefundReason("");
                  setRefundType("full");
                  setRefundAmount(String(payment?.amount ?? booking.totalAmount));
                  setRefundMethod("ORIGINAL");
                  setRefundOpen(true);
                }}
              />
            ) : null}
            {!canConfirmUpi &&
            !canConfirmCash &&
            !canConfirmBooking &&
            !canMarkCollected &&
            !canEditSplit &&
            !canEditSlots &&
            !canExtend &&
            !canCloseOut &&
            !canEditBooking &&
            !canEditPayment &&
            !canCancel &&
            !canRefund ? (
              <Text variant="small" color={colors.zinc600}>
                No actions available for this booking state.
              </Text>
            ) : null}
          </View>
        </SectionCard>

        {/* Edit-split inline form — only shown when remainder already
            collected. Same shape as mark-collected but POSTs to the
            edit-split endpoint instead. */}
        {editSplitOpen ? (
          <View style={[styles.collectCard, styles.editCard]}>
            <Text variant="bodyStrong" style={styles.collectTitle}>
              Edit collected split — ₹{venueTotal}
            </Text>
            <Text variant="small" color={colors.zinc500}>
              Adjust how the venue-side remainder was split. Cash + UPI +
              Discount must equal {formatRupees(venueTotal)}.
            </Text>
            <View style={styles.collectRow}>
              <View style={styles.collectField}>
                <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                  CASH
                </Text>
                <TextInput
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={editSplitCash}
                  onChangeText={setEditSplitCash}
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                />
              </View>
              <View style={styles.collectField}>
                <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                  UPI QR
                </Text>
                <TextInput
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={editSplitUpi}
                  onChangeText={setEditSplitUpi}
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                />
              </View>
              <View style={styles.collectField}>
                <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                  DISCOUNT
                </Text>
                <TextInput
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={editSplitDiscount}
                  onChangeText={setEditSplitDiscount}
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                />
              </View>
            </View>
            {/* What the three boxes add up to, live. Without it the only
                way to learn you have under-collected is the confirm
                dialog, which is too late to be reassuring. */}
            {(() => {
              const entered =
                Math.trunc(parseFloat(collectModal.cash) || 0) +
                Math.trunc(parseFloat(collectModal.upi) || 0) +
                Math.trunc(parseFloat(collectModal.discount) || 0);
              if (entered <= 0) return null;
              const left = venueDue - entered;
              return (
                <Text
                  variant="small"
                  color={
                    left === 0
                      ? colors.emerald400
                      : left < 0
                        ? "#f87171"
                        : "#fbbf24"
                  }
                  style={{ marginTop: 10 }}
                >
                  {formatRupees(entered)} of {formatRupees(venueDue)}
                  {left > 0
                    ? ` · ${formatRupees(left)} stays due at venue`
                    : left < 0
                      ? " · more than is owed"
                      : " · settles the booking"}
                </Text>
              );
            })()}
            <View style={styles.collectActions}>
              <Pressable
                onPress={() => setEditSplitOpen(false)}
                style={[styles.actionBtn, styles.actionBtnNeutral]}
              >
                <Text variant="small" color={colors.zinc300} weight="600">
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  const cash = Math.trunc(parseFloat(editSplitCash) || 0);
                  const upi = Math.trunc(parseFloat(editSplitUpi) || 0);
                  const discount = Math.trunc(
                    parseFloat(editSplitDiscount) || 0,
                  );
                  if (cash + upi + discount !== venueTotal) {
                    Alert.alert(
                      "Amounts don't match",
                      `Cash + UPI + Discount must equal ₹${venueTotal}.`,
                    );
                    return;
                  }
                  if (cash + upi <= 0) {
                    Alert.alert(
                      "Collection required",
                      "Enter at least one of Cash or UPI. A 100% discount is a refund.",
                    );
                    return;
                  }
                  editSplit.mutate({ cash, upi, discount });
                }}
                disabled={editSplit.isPending}
                style={[
                  styles.actionBtn,
                  styles.actionBtnSuccess,
                  editSplit.isPending && { opacity: 0.6 },
                ]}
              >
                <Text variant="small" color={colors.emerald400} weight="600">
                  {editSplit.isPending ? "Saving…" : "Save"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Quick +30 min extension inline form — pops open below the
            action buttons when the admin taps "+30 min earlier" or
            "+30 min later". Price input pre-fills with the server's
            suggested half-rate; admin can override (0 for free /
            courtesy, any positive int otherwise). */}
        {extendOpen ? (
          <View
            style={styles.refundForm}
            onLayout={(e) => {
              if (!shouldScrollToExtendRef.current) return;
              shouldScrollToExtendRef.current = false;
              // Land slightly above the card so the heading and the
              // price hint are both visible, not flush with the header.
              scrollRef.current?.scrollTo({
                y: Math.max(e.nativeEvent.layout.y - 24, 0),
                animated: true,
              });
            }}
          >
            <Text variant="bodyStrong">
              Extend +30 min{" "}
              {extendOpen.direction === "before"
                ? "before start"
                : "after end"}
            </Text>
            <Text variant="small" color={colors.zinc500}>
              Charge for the extra 30 min (₹). Pre-filled with half the
              adjacent slot&apos;s rate. Set 0 for a free / courtesy
              extension.
            </Text>
            {/* Pay-with-pass option. The server pins this to the pass
                the booking already redeems (it rejects any other id),
                so the payload's extendPass is the ONLY valid choice. */}
            {booking.extendPass ? (
              <Pressable
                onPress={() =>
                  setExtendOpen((prev) =>
                    prev ? { ...prev, usePass: !prev.usePass } : prev,
                  )
                }
                style={styles.passOption}
              >
                <Ticket size={14} color="#34d399" />
                <Text variant="small" color="#34d399" style={{ flex: 1 }}>
                  Take it from {booking.extendPass.name} (
                  {hoursLabel(booking.extendPass.remainingMinutes)} left)
                </Text>
                {extendOpen.usePass ? (
                  <CheckCircle2 size={16} color="#34d399" />
                ) : null}
              </Pressable>
            ) : null}
            {!extendOpen.usePass ? (
              <TextInput
                style={styles.collectInput}
                keyboardType="numeric"
                value={extendOpen.price}
                onChangeText={(t) =>
                  setExtendOpen((prev) =>
                    prev ? { ...prev, price: t } : prev,
                  )
                }
                placeholder="0"
                placeholderTextColor={colors.zinc600}
              />
            ) : null}
            <View style={styles.collectActions}>
              <Pressable
                onPress={() => setExtendOpen(null)}
                disabled={extend.isPending}
                style={[styles.actionBtn, styles.actionBtnNeutral]}
              >
                <Text variant="small" color={colors.zinc300} weight="600">
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  // Pass-paid extensions are ₹0 — the pass settles them.
                  if (extendOpen.usePass && booking.extendPass) {
                    extend.mutate({
                      direction: extendOpen.direction,
                      price: 0,
                      payWithPassId: booking.extendPass.id,
                    });
                    return;
                  }
                  const parsed = Number.parseInt(extendOpen.price, 10);
                  if (!Number.isFinite(parsed) || parsed < 0) {
                    Alert.alert(
                      "Invalid price",
                      "Enter a non-negative whole number (or 0 for a free extension).",
                    );
                    return;
                  }
                  extend.mutate({
                    direction: extendOpen.direction,
                    price: parsed,
                  });
                }}
                disabled={extend.isPending}
                style={[styles.actionBtn, styles.actionBtnSuccess]}
              >
                <Text variant="small" color={colors.foreground} weight="600">
                  {extend.isPending ? "Extending…" : "Apply"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Refund inline form — replicates the web Refund & Cancel
            modal: reason, full vs partial, method picker. The actual
            money-movement happens out-of-band on the gateway side
            (this just records + cancels). */}
        {refundOpen ? (
          <View style={styles.refundForm}>
            <Text variant="bodyStrong" color={colors.destructive}>
              Refund & Cancel
            </Text>
            <Text variant="small" color={colors.zinc500}>
              Reason for the refund (audit log).
            </Text>
            <TextInput
              style={styles.refundReasonInput}
              value={refundReason}
              onChangeText={setRefundReason}
              placeholder="e.g. Customer couldn't make it; weather"
              placeholderTextColor={colors.zinc600}
              multiline
            />
            <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
              REFUND TYPE
            </Text>
            <View style={styles.refundChoiceRow}>
              {(["full", "partial"] as const).map((t) => (
                <Pressable
                  key={t}
                  onPress={() => setRefundType(t)}
                  style={[
                    styles.refundChoice,
                    refundType === t && styles.refundChoiceSelected,
                  ]}
                >
                  <Text
                    variant="small"
                    color={
                      refundType === t ? colors.destructive : colors.zinc400
                    }
                    weight="500"
                  >
                    {t === "full" ? "Full" : "Partial"}
                  </Text>
                </Pressable>
              ))}
            </View>
            {refundType === "partial" ? (
              <View>
                <Text
                  variant="tiny"
                  color={colors.zinc500}
                  style={styles.collectLabel}
                >
                  AMOUNT (₹)
                </Text>
                <TextInput
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={refundAmount}
                  onChangeText={setRefundAmount}
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                />
              </View>
            ) : null}
            <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
              REFUND METHOD
            </Text>
            <View style={styles.refundChoiceRow}>
              {(["ORIGINAL", "CASH", "UPI", "BANK_TRANSFER"] as const).map((m) => (
                <Pressable
                  key={m}
                  onPress={() => setRefundMethod(m)}
                  style={[
                    styles.refundChoice,
                    refundMethod === m && styles.refundChoiceSelected,
                  ]}
                >
                  <Text
                    variant="tiny"
                    color={
                      refundMethod === m ? colors.destructive : colors.zinc400
                    }
                    weight="500"
                  >
                    {m === "ORIGINAL"
                      ? "Original"
                      : m === "BANK_TRANSFER"
                        ? "Bank"
                        : m}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.collectActions}>
              <Pressable
                onPress={() => setRefundOpen(false)}
                style={[styles.actionBtn, styles.actionBtnNeutral]}
              >
                <Text variant="small" color={colors.zinc300} weight="600">
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  if (!refundReason.trim()) {
                    Alert.alert("Reason required");
                    return;
                  }
                  if (
                    refundType === "partial" &&
                    (!refundAmount ||
                      Math.trunc(parseFloat(refundAmount)) <= 0)
                  ) {
                    Alert.alert("Invalid amount");
                    return;
                  }
                  Alert.alert(
                    "Refund and cancel?",
                    "This cancels the booking. Process the actual money refund on the gateway dashboard.",
                    [
                      { text: "Back", style: "cancel" },
                      {
                        text: "Refund & Cancel",
                        style: "destructive",
                        onPress: () => refund.mutate(),
                      },
                    ],
                  );
                }}
                disabled={refund.isPending}
                style={[
                  styles.actionBtn,
                  {
                    borderColor: "rgba(239, 68, 68, 0.30)",
                    backgroundColor: "rgba(239, 68, 68, 0.10)",
                  },
                  refund.isPending && { opacity: 0.6 },
                ]}
              >
                <Text variant="small" color={colors.destructive} weight="600">
                  {refund.isPending ? "…" : "Refund & Cancel"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Mark-collected sheet (RN doesn't have a native bottom-sheet
            in core; using an inline modal-ish card for simplicity).
            onLayout fires once the card has its real Y position; if
            the user just tapped a Mark Collected button (the ref
            flag is set), we scroll there + focus the Cash input so
            the keyboard pops without the user hunting for it. */}
        {collectModal.open ? (
          <View
            style={styles.collectCard}
            onLayout={(e) => {
              if (!shouldScrollToCollectRef.current) return;
              shouldScrollToCollectRef.current = false;
              const y = e.nativeEvent.layout.y;
              // Scroll a bit ABOVE the card's top so the heading +
              // helper text are clearly in view, not flush with the
              // status bar.
              scrollRef.current?.scrollTo({
                y: Math.max(y - 24, 0),
                animated: true,
              });
              // 350ms ≈ scroll animation duration. Focusing earlier
              // pops the keyboard mid-scroll which feels janky.
              setTimeout(() => collectCashInputRef.current?.focus(), 350);
            }}
          >
            <Text variant="bodyStrong" style={styles.collectTitle}>
              Mark ₹{venueDue} collected
            </Text>
            <Text variant="small" color={colors.zinc500}>
              Split across cash, UPI QR, and any goodwill discount the
              venue absorbs. Enter less than {formatRupees(venueDue)} to
              collect part now — the rest stays due at the venue.
            </Text>
            {/* The overwhelmingly common case at the counter is "they paid
                the whole thing, one way". Typing the figure into the right
                box for that is needless friction (and a chance to fat-finger
                an amount), so offer it in one tap — the split fields below
                stay for genuine splits. */}
            <View style={styles.collectQuickRow}>
              <Pressable
                onPress={() =>
                  setCollectModal((st) => ({
                    ...st,
                    cash: String(venueDue),
                    upi: "",
                    discount: "",
                  }))
                }
                style={({ pressed }) => [
                  styles.collectQuickBtn,
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text variant="small" weight="700" color={colors.emerald400}>
                  All {formatRupees(venueDue)} cash
                </Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  setCollectModal((st) => ({
                    ...st,
                    cash: "",
                    upi: String(venueDue),
                    discount: "",
                  }))
                }
                style={({ pressed }) => [
                  styles.collectQuickBtn,
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text variant="small" weight="700" color={colors.emerald400}>
                  All {formatRupees(venueDue)} UPI
                </Text>
              </Pressable>
            </View>
            <View style={styles.collectRow}>
              <View style={styles.collectField}>
                <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                  CASH
                </Text>
                <TextInput
                  ref={collectCashInputRef}
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={collectModal.cash}
                  onChangeText={(v) =>
                    setCollectModal((s) => ({ ...s, cash: v }))
                  }
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                  // Once the keyboard is up, pull the whole collect card
                  // above it so the inputs + Confirm button stay visible.
                  onFocus={() =>
                    setTimeout(
                      () => scrollRef.current?.scrollToEnd({ animated: true }),
                      250,
                    )
                  }
                  // Highlight the whole pre-filled value so the user
                  // can either accept it or just type to overwrite.
                  selectTextOnFocus
                />
              </View>
              <View style={styles.collectField}>
                <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                  UPI QR
                </Text>
                <TextInput
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={collectModal.upi}
                  onChangeText={(v) =>
                    setCollectModal((s) => ({ ...s, upi: v }))
                  }
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                />
              </View>
              <View style={styles.collectField}>
                <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                  DISCOUNT
                </Text>
                <TextInput
                  style={styles.collectInput}
                  keyboardType="numeric"
                  value={collectModal.discount}
                  onChangeText={(v) =>
                    setCollectModal((s) => ({ ...s, discount: v }))
                  }
                  placeholder="0"
                  placeholderTextColor={colors.zinc600}
                />
              </View>
            </View>
            {/* Which day this money counts as taken. The balance is
                routinely handed over at the counter and typed in later,
                so the clock at save time is the wrong answer often
                enough to matter — the collections report and the day's
                takings both read this date. Today stays selected unless
                someone changes it. */}
            <View style={{ gap: spacing["1.5"] }}>
              <Text variant="tiny" color={colors.zinc500} style={styles.collectLabel}>
                RECEIVED ON
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.dayChipRow}
              >
                {receivedDays.map(({ day, label }) => {
                  const selected = collectModal.receivedAt === day;
                  return (
                    <Pressable
                      key={day}
                      onPress={() =>
                        setCollectModal((st) => ({ ...st, receivedAt: day }))
                      }
                      style={({ pressed }) => [
                        styles.dayChip,
                        selected && styles.dayChipSelected,
                        pressed && { opacity: 0.75 },
                      ]}
                    >
                      <Text
                        variant="small"
                        weight={selected ? "700" : "600"}
                        color={selected ? colors.yellow400 : colors.zinc400}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              {collectModal.receivedAt !== receivedDays[0].day ? (
                <Text variant="tiny" color={colors.yellow400}>
                  Counts as collected on{" "}
                  {receivedDays.find((d) => d.day === collectModal.receivedAt)
                    ?.label ?? collectModal.receivedAt}
                  , not today
                </Text>
              ) : null}
            </View>
            <View style={styles.collectActions}>
              <Pressable
                onPress={() =>
                  setCollectModal({
                    open: false,
                    cash: "",
                    upi: "",
                    discount: "",
                    receivedAt: getTodayIST(),
                  })
                }
                style={[styles.actionBtn, styles.actionBtnNeutral]}
              >
                <Text variant="small" color={colors.zinc300} weight="600">
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={onMarkCollectedSubmit}
                disabled={markCollected.isPending}
                style={[
                  styles.actionBtn,
                  styles.actionBtnSuccess,
                  markCollected.isPending && { opacity: 0.6 },
                ]}
              >
                <Text variant="small" color={colors.emerald400} weight="600">
                  {markCollected.isPending ? "Saving…" : "Save"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Edit history */}
        {booking.editHistory && booking.editHistory.length > 0 ? (
          <SectionCard
            icon={<History size={14} color={colors.zinc500} />}
            title={`Audit (${booking.editHistory.length})`}
          >
            <View style={{ gap: spacing["2"] }}>
              {booking.editHistory.map((h) => (
                <View key={h.id} style={styles.auditRow}>
                  <Text variant="small" color={colors.zinc300} weight="600">
                    {h.editType.replace(/_/g, " ")}
                  </Text>
                  <Text variant="tiny" color={colors.zinc500}>
                    {h.adminUsername} ·{" "}
                    {new Date(h.createdAt).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                      day: "numeric",
                      month: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </Text>
                  {h.note ? (
                    <Text variant="tiny" color={colors.zinc400}>
                      {h.note}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          </SectionCard>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

// ─── Sub-components ─────────────────────────────────────────────────────────

function SectionCard({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        {icon}
        <Text variant="tiny" color={colors.zinc500} style={styles.cardTitle}>
          {title.toUpperCase()}
        </Text>
      </View>
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

function KV({
  label,
  value,
  mono,
  mutedValue,
  strike,
  bold,
  valueColor,
  rightIcon,
  smallLabel,
}: {
  label: string;
  value: string;
  mono?: boolean;
  mutedValue?: boolean;
  strike?: boolean;
  bold?: boolean;
  valueColor?: string;
  rightIcon?: React.ReactNode;
  smallLabel?: boolean;
}) {
  return (
    <View style={styles.kv}>
      <Text
        variant={smallLabel ? "tiny" : "small"}
        color={colors.zinc500}
      >
        {label}
      </Text>
      <View style={styles.kvRight}>
        {rightIcon}
        <Text
          variant={bold ? "bodyStrong" : smallLabel ? "tiny" : "small"}
          color={valueColor ?? (mutedValue ? colors.zinc500 : colors.foreground)}
          style={[
            mono && { fontFamily: "Courier" },
            strike && { textDecorationLine: "line-through" },
          ]}
        >
          {value}
        </Text>
      </View>
    </View>
  );
}

/**
 * What the booking cost before any admin touched it: the oldest edit's
 * `previousAmount`.
 *
 * Read rather than inferred. Deriving the original from the advance (advance
 * x 2, since a customer advance is always 50%) is wrong for admin-created
 * bookings, where the desk can type any advance it likes.
 */
function originalBookingTotal(
  history: Array<{ createdAt: string; previousAmount: number | null }> | undefined,
): number | null {
  if (!history?.length) return null;
  const oldest = history.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b));
  return oldest.previousAmount;
}

function PartialBlock({
  advance,
  total,
  collected,
  remainderCash,
  remainderUpi,
  remainderDiscount,
  remainderMethod,
  advanceMethod,
  originalTotal,
  onCollect,
}: {
  advance: number;
  total: number;
  collected: boolean;
  remainderCash: number | null;
  remainderUpi: number | null;
  remainderDiscount: number | null;
  remainderMethod: string | null;
  advanceMethod: string;
  originalTotal: number | null;
  onCollect: () => void;
}) {
  const venueTotal = Math.max(total - advance, 0);
  const remaining = collected ? 0 : venueTotal;
  const percentPaid = total > 0 ? Math.round((advance / total) * 100) : 0;
  // An advance is always 50% of what the customer was quoted, so any other
  // percentage means the total MOVED after the money arrived — an admin
  // changed the slot, date or price. Saying so stops the header reading as
  // if the customer chose to underpay. Mirrors the web booking detail.
  const repricedAfterPayment =
    advance > 0 && total > 0 && originalTotal !== null && originalTotal !== total;
  const cash = remainderCash ?? (remainderMethod === "CASH" ? venueTotal : 0);
  const upi = remainderUpi ?? (remainderMethod === "UPI_QR" ? venueTotal : 0);
  const discount = remainderDiscount ?? 0;
  const nonZeroLegs = [cash, upi, discount].filter((n) => (n ?? 0) > 0).length;
  const isSplit = nonZeroLegs > 1;
  const remainderLabel = collected
    ? isSplit
      ? [
          (cash ?? 0) > 0 ? `${formatRupees(cash)} Cash` : null,
          (upi ?? 0) > 0 ? `${formatRupees(upi)} UPI` : null,
          discount > 0 ? `${formatRupees(discount)} Discount` : null,
        ]
          .filter(Boolean)
          .join(" + ")
      : (cash ?? 0) > 0
        ? "Cash"
        : (upi ?? 0) > 0
          ? "UPI QR"
          : discount > 0
            ? "Discount"
            : remainderMethod
              ? methodLabel(remainderMethod)
              : null
    : null;

  return (
    <View
      style={[
        styles.partialBlock,
        {
          borderColor: collected
            ? "rgba(34, 197, 94, 0.30)"
            : "rgba(245, 158, 11, 0.40)",
          backgroundColor: collected
            ? "rgba(34, 197, 94, 0.10)"
            : "rgba(245, 158, 11, 0.10)",
        },
      ]}
    >
      <View style={styles.partialHead}>
        {collected ? (
          <CheckCircle2 size={14} color={colors.emerald400} />
        ) : (
          <Banknote size={14} color={colors.yellow400} />
        )}
        <Text
          variant="tiny"
          color={collected ? colors.emerald400 : colors.yellow400}
          style={styles.partialHeadText}
        >
          {collected
            ? `PAID IN FULL · ${percentPaid}% WAS ADVANCE`
            : `${percentPaid}% ADVANCE BOOKING`}
        </Text>
      </View>
      {repricedAfterPayment ? (
        <Text variant="tiny" color={colors.zinc400} style={styles.repricedNote}>
          Edited after payment — this booking was{" "}
          {formatRupees(originalTotal ?? 0)} when {formatRupees(advance)} was
          paid, and is now {formatRupees(total)}. See Audit below.
        </Text>
      ) : null}
      <View style={styles.kv}>
        <Text variant="tiny" color={colors.zinc400}>
          Advance paid · {methodLabel(advanceMethod)}
        </Text>
        <Text variant="small" color={colors.emerald400} weight="600">
          {formatRupees(advance)}
        </Text>
      </View>
      <View style={styles.kv}>
        <Text
          variant="tiny"
          color={collected ? "#a7f3d0" : "#fcd34d"}
        >
          {collected
            ? `Collected at venue${remainderLabel ? ` · ${remainderLabel}` : ""}`
            : "Collect at venue"}
        </Text>
        <Text
          variant="bodyStrong"
          color={collected ? "#86efac" : "#fde68a"}
        >
          {formatRupees(collected ? venueTotal : remaining)}
        </Text>
      </View>
      {!collected ? (
        <Pressable onPress={onCollect} style={styles.partialCta}>
          <Banknote size={14} color={colors.yellow400} />
          <Text variant="small" color={colors.yellow400} weight="600">
            Mark {formatRupees(remaining)} collected
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function ActionButton({
  label,
  icon,
  tone,
  onPress,
  loading,
}: {
  label: string;
  icon: React.ReactNode;
  tone: "success" | "warning" | "danger" | "neutral" | "info";
  onPress: () => void;
  loading?: boolean;
}) {
  const palette = {
    success: { border: "rgba(34, 197, 94, 0.30)", bg: "rgba(34, 197, 94, 0.10)" },
    warning: { border: "rgba(245, 158, 11, 0.40)", bg: "rgba(245, 158, 11, 0.10)" },
    danger: { border: "rgba(239, 68, 68, 0.30)", bg: "rgba(239, 68, 68, 0.10)" },
    neutral: { border: colors.zinc800, bg: colors.zinc900 },
    info: { border: "rgba(96, 165, 250, 0.30)", bg: "rgba(96, 165, 250, 0.10)" },
  }[tone];
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      style={({ pressed }) => [
        styles.actionBtn,
        { borderColor: palette.border, backgroundColor: palette.bg },
        (pressed || loading) && { opacity: 0.7 },
      ]}
    >
      {icon}
      <Text variant="small" color={colors.foreground} weight="600">
        {loading ? "…" : label}
      </Text>
    </Pressable>
  );
}

function DetailSkeleton() {
  return (
    <Screen padded={false}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Skeleton width="40%" height={28} rounded="full" />
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={styles.card}>
            <Skeleton width="30%" height={11} />
            <View style={{ gap: spacing["2"], marginTop: spacing["2"] }}>
              {[0, 1, 2].map((j) => (
                <View key={j} style={styles.kv}>
                  <Skeleton width={70} height={11} />
                  <Skeleton width={120} height={12} />
                </View>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function methodLabel(m: string): string {
  return m === "UPI_QR" ? "UPI QR" : m.charAt(0) + m.slice(1).toLowerCase();
}

function sportEmoji(s: string): string {
  return s === "CRICKET" ? "🏏" : s === "FOOTBALL" ? "⚽" : "🏓";
}

/**
 * Status banner presentation. COMPLETED and ABSENT are terminal but
 * NOT cancelled — the venue kept the advance as earnings — so they get
 * their own label + tone instead of reading as a red "Cancelled",
 * which the Payment card directly contradicts for ABSENT.
 */
const BANNER: Record<
  string,
  { label: string; tone: string; border: string; bg: string }
> = {
  CONFIRMED: {
    label: "Confirmed",
    tone: colors.emerald400,
    border: "rgba(34, 197, 94, 0.30)",
    bg: "rgba(34, 197, 94, 0.10)",
  },
  PENDING: {
    label: "Pending",
    tone: colors.yellow400,
    border: "rgba(245, 158, 11, 0.40)",
    bg: "rgba(245, 158, 11, 0.10)",
  },
  COMPLETED: {
    label: "Completed",
    tone: colors.emerald400,
    border: "rgba(34, 197, 94, 0.30)",
    bg: "rgba(34, 197, 94, 0.10)",
  },
  ABSENT: {
    label: "Absent · no-show",
    tone: colors.warning,
    border: "rgba(245, 158, 11, 0.40)",
    bg: "rgba(245, 158, 11, 0.10)",
  },
  CANCELLED: {
    label: "Cancelled",
    tone: colors.destructive,
    border: "rgba(239, 68, 68, 0.30)",
    bg: "rgba(239, 68, 68, 0.10)",
  },
};

// ─── Styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: spacing["5"],
    paddingTop: spacing["3"],
    // Generous bottom room so the collect form (last card) can scroll
    // fully above the keyboard once it's open.
    paddingBottom: 120,
    gap: spacing["3"],
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing["3"],
    padding: spacing["6"],
  },
  statusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["2"],
    paddingHorizontal: spacing["4"],
    paddingVertical: spacing["2.5"],
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.zinc800,
    backgroundColor: colors.zinc900,
    padding: spacing["4"],
    gap: spacing["3"],
  },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["1.5"],
  },
  cardTitle: { letterSpacing: 1.5, fontWeight: "700" },
  cardBody: { gap: spacing["2"] },
  kv: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  kvRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["1.5"],
  },

  partialBlock: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing["3"],
    gap: spacing["1.5"],
    marginTop: spacing["1"],
  },
  partialHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["1.5"],
  },
  partialHeadText: { letterSpacing: 1, fontWeight: "700" },
  repricedNote: { marginTop: 6, lineHeight: 16 },
  partialCta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing["1.5"],
    paddingVertical: spacing["2.5"],
    marginTop: spacing["1"],
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.40)",
    backgroundColor: "rgba(245, 158, 11, 0.05)",
  },

  refundBlock: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "rgba(96, 165, 250, 0.30)",
    backgroundColor: "rgba(96, 165, 250, 0.10)",
    padding: spacing["3"],
    gap: spacing["1.5"],
    marginTop: spacing["1"],
  },
  refundHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["1.5"],
  },
  refundHeadText: { letterSpacing: 1, fontWeight: "700" },
  refundHelp: { marginTop: spacing["1"] },

  passBlock: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "rgba(52, 211, 153, 0.30)",
    backgroundColor: "rgba(52, 211, 153, 0.10)",
    padding: spacing["3"],
    gap: spacing["1.5"],
    marginTop: spacing["1"],
  },
  passHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["1.5"],
  },
  passHeadText: { letterSpacing: 1, fontWeight: "700" },
  passOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing["2"],
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "rgba(52, 211, 153, 0.30)",
    backgroundColor: "rgba(52, 211, 153, 0.10)",
    paddingHorizontal: spacing["3"],
    paddingVertical: spacing["2.5"],
  },

  actions: { gap: spacing["2"] },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing["2"],
    paddingHorizontal: spacing["4"],
    paddingVertical: spacing["3"],
    borderRadius: radius.md,
    borderWidth: 1,
  },
  actionBtnNeutral: {
    borderColor: colors.zinc800,
    backgroundColor: colors.zinc900,
  },
  actionBtnSuccess: {
    borderColor: "rgba(34, 197, 94, 0.30)",
    backgroundColor: "rgba(34, 197, 94, 0.10)",
  },

  collectCard: {
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.40)",
    backgroundColor: "rgba(245, 158, 11, 0.06)",
    padding: spacing["4"],
    gap: spacing["3"],
  },
  // Edit-split borrows the collect card style but recolors so the
  // user sees this is an edit, not the initial collection.
  editCard: {
    borderColor: colors.zinc700,
    backgroundColor: colors.zinc900,
  },
  refundForm: {
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: "rgba(239, 68, 68, 0.30)",
    backgroundColor: "rgba(239, 68, 68, 0.06)",
    padding: spacing["4"],
    gap: spacing["3"],
  },
  refundReasonInput: {
    borderWidth: 1,
    borderColor: colors.zinc700,
    borderRadius: 8,
    paddingHorizontal: spacing["3"],
    paddingVertical: spacing["2.5"],
    color: colors.foreground,
    backgroundColor: colors.background,
    fontSize: 14,
    minHeight: 60,
    textAlignVertical: "top",
  },
  refundChoiceRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing["2"],
  },
  refundChoice: {
    paddingHorizontal: spacing["3"],
    paddingVertical: spacing["2"],
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.zinc800,
    backgroundColor: colors.zinc800_50,
  },
  refundChoiceSelected: {
    borderColor: "rgba(239, 68, 68, 0.40)",
    backgroundColor: "rgba(239, 68, 68, 0.10)",
  },
  collectQuickRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing["2"],
  },
  collectQuickBtn: {
    flexGrow: 1,
    alignItems: "center",
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: "rgba(16,185,129,0.45)",
    backgroundColor: "rgba(16,185,129,0.10)",
    paddingHorizontal: spacing["3"],
    paddingVertical: spacing["2"],
  },
  collectTitle: { color: colors.yellow400 },
  collectRow: {
    flexDirection: "row",
    gap: spacing["3"],
  },
  collectField: { flex: 1, gap: spacing["1.5"] },
  collectLabel: { letterSpacing: 1, fontWeight: "700" },
  collectInput: {
    borderWidth: 1,
    borderColor: colors.zinc700,
    borderRadius: 8,
    paddingHorizontal: spacing["3"],
    paddingVertical: spacing["2.5"],
    color: colors.foreground,
    backgroundColor: colors.background,
    fontSize: 14,
  },
  collectActions: {
    flexDirection: "row",
    gap: spacing["2"],
  },
  dayChipRow: {
    flexDirection: "row",
    gap: spacing["2"],
    paddingRight: spacing["3"],
  },
  dayChip: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.zinc800,
    backgroundColor: colors.zinc800_50,
    paddingHorizontal: spacing["3"],
    paddingVertical: spacing["1.5"],
  },
  dayChipSelected: {
    borderColor: "rgba(251,191,36,0.45)",
    backgroundColor: "rgba(251,191,36,0.10)",
  },

  auditRow: {
    paddingVertical: spacing["2"],
    borderRadius: radius.sm,
    backgroundColor: colors.background,
    paddingHorizontal: spacing["3"],
    gap: 2,
  },
});
