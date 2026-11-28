import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import { Text } from "../../components/ui/Text";
import { colors, radius, spacing } from "../../theme";
import { formatRupees } from "../../lib/format";
import {
  adminCafeApi,
  getCafeOrderDue,
  settleCafeOrderDue,
  addOrderItems,
  cancelOrderItems,
  deleteCafeSettlement,
  updateCafeSettlement,
  getOrderHistory,
  type CafeOrderEdit,
  type CafeDue,
  type CafeOrderHistoryRow,
  type CafePaymentDetail,
  type CafePaymentStatus,
} from "../../lib/admin-cafe";
import {
  countsAsCaptured,
  pendingAfterCapture,
  round2,
  statusForCapture,
} from "../../lib/cafe-capture";
import type { AdminCafeStackParamList } from "../../navigation/types";
import {
  getRecentDatesIST,
  istDateKeyOf,
  shortDayLabelIST,
} from "../../lib/ist-date";

/**
 * One cafe order, in full.
 *
 * The list previously went nowhere on tap — a dead end for anything the
 * row could not fit: the item breakdown, the payment split, the
 * outstanding balance, and the status actions.
 *
 * The order arrives as a route param rather than being refetched: the list
 * already holds every field this screen shows, so a detail endpoint would
 * be a second source of the same truth. The one thing it does fetch is the
 * balance, because that changes as instalments are recorded here.
 */

const STATUS_FLOW: Record<string, string | null> = {
  PENDING: "PREPARING",
  PREPARING: "READY",
  READY: "COMPLETED",
  COMPLETED: null,
  CANCELLED: null,
};

const STATUS_TONE: Record<string, string> = {
  PENDING: colors.yellow400,
  PREPARING: "#7dd3fc",
  READY: colors.emerald400,
  COMPLETED: colors.emerald400,
  CANCELLED: "#f87171",
};

export function AdminCafeOrderDetailScreen() {
  const route = useRoute<RouteProp<AdminCafeStackParamList, "AdminCafeOrderDetail">>();
  const navigation = useNavigation();
  const [order, setOrder] = useState<CafeOrderHistoryRow>(route.params.order);
  const [due, setDue] = useState<CafeDue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<CafeOrderEdit[]>([]);
  const [menu, setMenu] = useState<{ id: string; name: string; price: number }[]>([]);
  const [editing, setEditing] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [editingDate, setEditingDate] = useState(false);

  // ── Edit Payment ───────────────────────────────────────────────
  // Fetched rather than taken from the order row: the row carries the
  // method and status but not the CAPTURED amount or its split, and
  // those are the figures being corrected.
  const [payInfo, setPayInfo] = useState<CafePaymentDetail | null>(null);
  const [editingPay, setEditingPay] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payCash, setPayCash] = useState("");
  const [payUpi, setPayUpi] = useState("");
  const [payDiscount, setPayDiscount] = useState("");
  const [payStatus, setPayStatus] = useState<CafePaymentStatus>("COMPLETED");
  const [paySplitShown, setPaySplitShown] = useState(false);

  // ── Correcting one recorded instalment ─────────────────────────
  const [editSettlementId, setEditSettlementId] = useState<string | null>(null);
  const [sCash, setSCash] = useState("");
  const [sUpi, setSUpi] = useState("");
  const [sDate, setSDate] = useState("");
  const [sNote, setSNote] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [collecting, setCollecting] = useState(false);
  const [cash, setCash] = useState("");
  const [upi, setUpi] = useState("");

  async function loadDue() {
    try {
      setDue(await getCafeOrderDue(order.id));
    } catch {
      // No balance info just hides that card; it must not blank the screen.
      setDue(null);
    }
  }

  async function loadHistory() {
    try {
      setHistory((await getOrderHistory(order.id)).history);
    } catch {
      setHistory([]);
    }
  }

  async function loadMenu() {
    try {
      const res = await adminCafeApi.items();
      setMenu(res.items.map((i) => ({ id: i.id, name: i.name, price: i.price })));
    } catch {
      setMenu([]);
    }
  }

  /** Items and totals are recomputed server-side, so after any edit the
   *  screen refetches rather than patching its local copy — guessing the
   *  new total here is how the app and the till start disagreeing. */
  async function afterItemEdit() {
    await Promise.all([loadDue(), loadHistory()]);
    Alert.alert("Order updated", "Reopen the order to see the new totals.");
  }

  useEffect(() => {
    void loadHistory();
    void loadMenu();
    void loadDue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  const next = STATUS_FLOW[order.status] ?? null;

  /**
   * Move the order to another day. Chips rather than a date picker:
   * a picker needs a native module, a native module needs a store
   * build, and this has to ship over the air (gotcha 33).
   */
  async function saveDate(dateKey: string) {
    setError(null);
    setBusy(true);
    try {
      await adminCafeApi.setOrderDate(order.id, dateKey);
      // Keep the local row in step without a refetch — the list that
      // handed us this order is the only other holder of it. Mirror
      // what the server stamps: a back-date gets IST midday, but
      // "today" keeps the real clock, so an ordinary sale moved back
      // and forth does not end up reading 12:00.
      const todayKey = getRecentDatesIST(1)[0];
      setOrder((o) => ({
        ...o,
        createdAt:
          dateKey === todayKey
            ? new Date().toISOString()
            : new Date(`${dateKey}T12:00:00+05:30`).toISOString(),
      }));
      setEditingDate(false);
      await loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change the date");
    } finally {
      setBusy(false);
    }
  }

  function openSettlementEditor(s: CafeDue["settlements"][number]) {
    setError(null);
    setEditSettlementId(s.id);
    setSCash(s.cashAmount ? String(s.cashAmount) : "");
    setSUpi(s.upiAmount ? String(s.upiAmount) : "");
    // istDateKeyOf, not a slice of the ISO string: between midnight
    // and 05:30 IST the UTC day is still yesterday, and feeding that
    // back on save walks the instalment a day earlier each edit.
    setSDate(istDateKeyOf(s.receivedAt));
    setSNote(s.note ?? "");
  }

  async function saveSettlement() {
    if (!editSettlementId) return;
    setError(null);
    setBusy(true);
    try {
      await updateCafeSettlement({
        settlementId: editSettlementId,
        cashAmount: Number(sCash) || 0,
        upiAmount: Number(sUpi) || 0,
        receivedAt: sDate,
        note: sNote.trim() || undefined,
      });
      setEditSettlementId(null);
      await Promise.all([loadDue(), loadHistory()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the instalment");
    } finally {
      setBusy(false);
    }
  }

  function confirmRemoveSettlement(id: string, amount: number) {
    Alert.alert(
      "Remove this instalment?",
      `The order's balance goes back up by ${formatRupees(amount)}. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            setError(null);
            setBusy(true);
            deleteCafeSettlement(id)
              .then(async () => {
                setEditSettlementId(null);
                await Promise.all([loadDue(), loadHistory()]);
              })
              .catch((e) =>
                setError(
                  e instanceof Error ? e.message : "Could not remove it",
                ),
              )
              .finally(() => setBusy(false));
          },
        },
      ],
    );
  }

  async function openPaymentEditor() {
    setError(null);
    setBusy(true);
    try {
      const info = await adminCafeApi.getPayment(order.id);
      setPayInfo(info);
      const p = info.payment;
      if (!p) {
        setError("This order has no payment record to edit");
        return;
      }
      setPayAmount(String(p.amount));
      setPayCash(p.splitCashAmount != null ? String(p.splitCashAmount) : "");
      setPayUpi(p.splitUpiAmount != null ? String(p.splitUpiAmount) : "");
      setPayDiscount(
        p.splitDiscountAmount != null && p.splitDiscountAmount > 0
          ? String(p.splitDiscountAmount)
          : "",
      );
      setPayStatus(p.status);
      setPaySplitShown(false);
      setEditingPay(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the payment");
    } finally {
      setBusy(false);
    }
  }

  async function savePayment() {
    if (!payInfo?.payment) return;
    setError(null);
    setBusy(true);
    try {
      const prev = payInfo.payment;
      const hadSplit =
        prev.splitCashAmount !== null ||
        prev.splitUpiAmount !== null ||
        prev.splitDiscountAmount !== null;
      const splitShown = hadSplit || paySplitShown;

      await adminCafeApi.updatePayment(order.id, {
        amount: round2(Number(payAmount) || 0),
        status: payStatus,
        split: splitShown
          ? {
              cashAmount: Number(payCash) || 0,
              upiAmount: Number(payUpi) || 0,
              discountAmount: Number(payDiscount) || 0,
            }
          : hadSplit
            ? null
            : undefined,
      });
      setEditingPay(false);
      setOrder((o) => ({ ...o, paymentStatus: payStatus }));
      await Promise.all([loadDue(), loadHistory()]);
    } catch (e) {
      // The server's refusal is the useful message here — it names the
      // ceiling or the figure the slices must reach.
      setError(e instanceof Error ? e.message : "Could not save the payment");
    } finally {
      setBusy(false);
    }
  }

  async function saveNote() {
    setBusy(true);
    setError(null);
    try {
      const res = await adminCafeApi.setOrderNote(order.id, noteDraft);
      // Take the server's version back rather than the draft: it is the
      // one that has been trimmed, and "" comes back as null.
      setOrder((o) => ({ ...o, note: res.note }));
      setEditingNote(false);
      void loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setBusy(false);
    }
  }

  async function advance() {
    if (!next) return;
    setBusy(true);
    setError(null);
    try {
      await adminCafeApi.setOrderStatus(order.id, next as never);
      setOrder((o) => ({ ...o, status: next as never }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update status");
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    Alert.alert("Cancel this order?", "This cannot be undone.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Cancel order",
        style: "destructive",
        onPress: async () => {
          setBusy(true);
          try {
            await adminCafeApi.cancelOrder(order.id, "Cancelled by admin");
            setOrder((o) => ({ ...o, status: "CANCELLED" as never }));
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not cancel");
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  async function settle() {
    setBusy(true);
    setError(null);
    try {
      const res = await settleCafeOrderDue({
        orderId: order.id,
        cashAmount: Number(cash) || 0,
        upiAmount: Number(upi) || 0,
      });
      if (!res.success) {
        setError(res.error);
        return;
      }
      setCash("");
      setUpi("");
      setCollecting(false);
      await loadDue();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not record the payment");
    } finally {
      setBusy(false);
    }
  }

  const customer = order.user?.name || order.guestName || "Walk-in";
  const phone = order.user?.phone || order.guestPhone;

  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text variant="bodyStrong" color={colors.foreground}>
            {order.orderNumber}
          </Text>
          <Text weight="700" color={STATUS_TONE[order.status] ?? colors.zinc400}>
            {order.status}
          </Text>
        </View>
        <Pressable onPress={() => setEditingDate((v) => !v)} hitSlop={6}>
          <Text variant="small" color={colors.zinc500}>
            {new Date(order.createdAt).toLocaleString("en-IN", {
              day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
              timeZone: "Asia/Kolkata",
            })}
            <Text variant="small" color={colors.zinc600}>
              {"  ·  tap to change the day"}
            </Text>
          </Text>
        </Pressable>
        {editingDate ? (
          <View style={{ marginTop: 8, gap: spacing["2"] }}>
            <Text variant="tiny" color={colors.zinc500}>
              The day this sale is reported on. The payment date moves with
              it; a balance collected later keeps the day it arrived.
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.row}>
                {getRecentDatesIST(14).map((d) => {
                  const active = d === istDateKeyOf(order.createdAt);
                  return (
                    <Pressable
                      key={d}
                      disabled={busy}
                      onPress={() => void saveDate(d)}
                      style={[styles.btn, active && styles.btnActive]}
                    >
                      <Text
                        variant="small"
                        color={active ? colors.emerald400 : colors.zinc400}
                      >
                        {shortDayLabelIST(d)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        ) : null}
        {/* Note — editable. Shown even when empty, because adding one
            after the fact is at least as common as fixing one. */}
        {editingNote ? (
          <View style={{ marginTop: 8, gap: spacing["2"] }}>
            <TextInput
              style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]}
              placeholder="Table number, allergy, anything worth recording"
              placeholderTextColor={colors.zinc600}
              value={noteDraft}
              onChangeText={setNoteDraft}
              multiline
              maxLength={500}
            />
            <View style={styles.row}>
              <Pressable disabled={busy} onPress={saveNote} style={styles.btn}>
                <Text variant="small" color={colors.emerald400}>
                  Save note
                </Text>
              </Pressable>
              <Pressable onPress={() => setEditingNote(false)} style={styles.btn}>
                <Text variant="small" color={colors.zinc400}>
                  Cancel
                </Text>
              </Pressable>
              {order.note ? (
                <Pressable onPress={() => setNoteDraft("")} style={styles.btn}>
                  <Text variant="small" color={colors.zinc500}>
                    Clear
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : (
          <Pressable
            onPress={() => {
              setNoteDraft(order.note ?? "");
              setEditingNote(true);
            }}
            style={{ marginTop: 6 }}
            hitSlop={6}
          >
            <Text
              variant="small"
              color={order.note ? colors.yellow400 : colors.zinc600}
            >
              {order.note ? `📝 ${order.note}` : "📝 Add a note"}
              <Text variant="small" color={colors.zinc600}>
                {"  ·  tap to edit"}
              </Text>
            </Text>
          </Pressable>
        )}
      </View>

      {/* CUSTOMER — its own section on web, so its own card here. */}
      <View style={styles.card}>
        <Text variant="small" color={colors.zinc500}>CUSTOMER</Text>
        <Text color={colors.foreground}>{customer}</Text>
        {phone ? (
          <Text variant="small" color={colors.zinc400}>{phone}</Text>
        ) : null}
      </View>

      {/* PAYMENT */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text variant="small" color={colors.zinc500}>PAYMENT</Text>
          {!editingPay ? (
            <Pressable disabled={busy} onPress={() => void openPaymentEditor()} hitSlop={6}>
              <Text variant="small" color={colors.emerald400}>Edit</Text>
            </Pressable>
          ) : null}
        </View>

        {order.paymentMethod || order.paymentStatus ? (
          <View style={styles.rowBetween}>
            <Text variant="small" color={colors.zinc300}>
              {order.paymentMethod ?? "—"}
            </Text>
            <Text variant="small" color={colors.zinc300}>
              {order.paymentStatus ?? "—"}
            </Text>
          </View>
        ) : (
          <Text variant="small" color={colors.zinc500}>No payment info</Text>
        )}

        {editingPay && payInfo?.payment ? (() => {
          // Everything below is previewed with the SAME helpers the
          // server validates with (lib/cafe-capture.ts, mirrored into
          // the app and pinned by a parity test), so the figure on the
          // phone cannot disagree with what gets written.
          const prev = payInfo.payment;
          const hadSplit =
            prev.splitCashAmount !== null ||
            prev.splitUpiAmount !== null ||
            prev.splitDiscountAmount !== null;
          const splitShown = hadSplit || paySplitShown;

          const captured = round2(Number(payAmount) || 0);
          const ceiling = round2(payInfo.totalAmount - payInfo.settledLater);
          const overCeiling = captured - ceiling > 0.01;

          const cashN = Number(payCash) || 0;
          const upiN = Number(payUpi) || 0;
          const discN = Number(payDiscount) || 0;
          const sliceSum = round2(cashN + upiN + discN);
          const unallocated = round2(captured - sliceSum);
          const balanced = !splitShown || Math.abs(unallocated) < 0.01;
          const hasMoney =
            !splitShown || captured <= 0.01 || cashN + upiN > 0;

          // A PENDING / REFUNDED / FAILED row contributes nothing to
          // what has been captured, exactly as the due panel reads it.
          const counted = countsAsCaptured(payStatus) ? captured : 0;
          const pending = pendingAfterCapture(
            payInfo.totalAmount,
            counted,
            payInfo.settledLater,
          );
          const derived = statusForCapture(
            payInfo.totalAmount,
            captured,
            payInfo.settledLater,
          );
          const canSave =
            !busy &&
            payAmount.trim() !== "" &&
            Number.isFinite(Number(payAmount)) &&
            captured >= 0 &&
            !overCeiling &&
            balanced &&
            hasMoney;

          return (
            <View style={{ marginTop: 10, gap: spacing["2"] }}>
              <Text variant="tiny" color={colors.zinc500}>
                Collected at the counter — not the order total. The gap is
                what shows as pending.
              </Text>
              <TextInput
                style={styles.input}
                keyboardType="numeric"
                placeholder="Collected ₹"
                placeholderTextColor={colors.zinc600}
                value={payAmount}
                onChangeText={setPayAmount}
              />
              {overCeiling ? (
                <Text variant="tiny" color={colors.destructive}>
                  Cannot exceed {formatRupees(ceiling)}
                  {payInfo.settledLater > 0
                    ? ` — bill ${formatRupees(payInfo.totalAmount)} less ${formatRupees(payInfo.settledLater)} already settled later`
                    : " — the order total"}
                  .
                </Text>
              ) : null}

              {splitShown ? (
                <>
                  <View style={styles.row}>
                    <TextInput style={styles.input} keyboardType="numeric" placeholder="Cash ₹" placeholderTextColor={colors.zinc600} value={payCash} onChangeText={setPayCash} />
                    <TextInput style={styles.input} keyboardType="numeric" placeholder="UPI ₹" placeholderTextColor={colors.zinc600} value={payUpi} onChangeText={setPayUpi} />
                  </View>
                  <TextInput style={styles.input} keyboardType="numeric" placeholder="Discount ₹ (optional)" placeholderTextColor={colors.zinc600} value={payDiscount} onChangeText={setPayDiscount} />
                  {!balanced ? (
                    <View style={{ gap: spacing["2"] }}>
                      <Text variant="tiny" color={colors.yellow400}>
                        {unallocated > 0
                          ? `${formatRupees(unallocated)} of the collected amount is unaccounted for`
                          : `${formatRupees(Math.abs(unallocated))} more than was collected`}
                      </Text>
                      <View style={styles.row}>
                        <Pressable
                          onPress={() => setPayCash(String(round2(Math.max(0, cashN + unallocated))))}
                          style={styles.btn}
                        >
                          <Text variant="small" color={colors.yellow400}>
                            {unallocated > 0 ? "Add to cash" : "Take from cash"}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setPayUpi(String(round2(Math.max(0, upiN + unallocated))))}
                          style={styles.btn}
                        >
                          <Text variant="small" color={colors.yellow400}>
                            {unallocated > 0 ? "Add to UPI" : "Take from UPI"}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : !hasMoney ? (
                    <Text variant="tiny" color={colors.destructive}>
                      Cash or UPI must carry some of it.
                    </Text>
                  ) : null}
                  {!hadSplit ? (
                    <Pressable
                      onPress={() => {
                        setPayCash("");
                        setPayUpi("");
                        setPayDiscount("");
                        setPaySplitShown(false);
                      }}
                      hitSlop={6}
                    >
                      <Text variant="tiny" color={colors.zinc500}>Not a split</Text>
                    </Pressable>
                  ) : null}
                </>
              ) : (
                <Pressable
                  onPress={() => {
                    // Seed the whole captured amount onto the method
                    // already on the payment, so the admin moves money
                    // out of it rather than retyping the breakdown.
                    if (prev.method === "CASH" || prev.method === "FREE") {
                      setPayCash(String(captured));
                      setPayUpi("");
                    } else {
                      setPayUpi(String(captured));
                      setPayCash("");
                    }
                    setPayDiscount("");
                    setPaySplitShown(true);
                  }}
                  style={styles.btn}
                >
                  <Text variant="small" color={colors.zinc400}>
                    Split across cash / UPI / discount
                  </Text>
                </Pressable>
              )}

              {/* Status. REFUNDED / FAILED stay manual — they are claims
                  about the transaction, not about the arithmetic. */}
              <View style={styles.row}>
                {(["PENDING", "PARTIAL", "COMPLETED", "REFUNDED", "FAILED"] as CafePaymentStatus[]).map((st) => (
                  <Pressable
                    key={st}
                    onPress={() => setPayStatus(st)}
                    style={[styles.btn, payStatus === st && styles.btnActive]}
                  >
                    <Text
                      variant="tiny"
                      color={payStatus === st ? colors.emerald400 : colors.zinc400}
                    >
                      {st}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {payStatus !== derived &&
              payStatus !== "REFUNDED" &&
              payStatus !== "FAILED" ? (
                <Pressable onPress={() => setPayStatus(derived)} hitSlop={6}>
                  <Text variant="tiny" color="#7dd3fc">
                    These figures make it {derived} — tap to set that.
                  </Text>
                </Pressable>
              ) : null}

              <View style={styles.rowBetween}>
                <Text variant="small" color={colors.zinc500}>Pending after save</Text>
                <Text
                  weight="700"
                  color={pending > 0.01 ? colors.yellow400 : colors.emerald400}
                >
                  {formatRupees(pending)}
                </Text>
              </View>

              <View style={styles.row}>
                <Pressable
                  disabled={!canSave}
                  onPress={() => void savePayment()}
                  style={[styles.btn, !canSave && { opacity: 0.5 }]}
                >
                  <Text variant="small" color={colors.emerald400}>Save payment</Text>
                </Pressable>
                <Pressable onPress={() => setEditingPay(false)} style={styles.btn}>
                  <Text variant="small" color={colors.zinc400}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          );
        })() : null}
      </View>

      {/* ORDER ITEMS */}
      <View style={styles.card}>
        <Text variant="small" color={colors.zinc500}>ORDER ITEMS</Text>
        {order.items.map((i) => (
          <View key={i.id} style={styles.rowBetween}>
            <Text variant="small" color={colors.zinc300}>
              {i.quantity}× {i.itemName}
            </Text>
            <Text variant="small" color={colors.zinc300}>
              {formatRupees(i.unitPrice * i.quantity)}
            </Text>
          </View>
        ))}
        <View style={[styles.rowBetween, styles.totalRow]}>
          <Text weight="700" color={colors.foreground}>Total</Text>
          <Text weight="700" color={colors.foreground}>
            {formatRupees(order.totalAmount)}
          </Text>
        </View>
      </View>

      {/* Balance + the instalments against it. Rendered when money is
          owed OR when instalments exist: a settled order's list is the
          only place a mis-recorded instalment can be corrected. */}
      {due && (due.dueAmount > 0 || due.settlements.length > 0) && (
        <View style={[styles.card, due.dueAmount > 0 ? styles.dueCard : null]}>
          <View style={styles.rowBetween}>
            <Text weight="700" color={colors.foreground}>
              {due.dueAmount > 0 ? "Pending" : "Balance cleared"}
            </Text>
            <Text
              weight="700"
              color={due.dueAmount > 0 ? colors.yellow400 : colors.emerald400}
            >
              {formatRupees(due.dueAmount)}
            </Text>
          </View>
          <Text variant="small" color={colors.zinc400}>
            {formatRupees(due.collectedAtCounter)} at the counter
            {due.collectedLater > 0 ? ` · ${formatRupees(due.collectedLater)} later` : ""}
          </Text>

          {/* Each instalment, tappable to correct. */}
          {due.settlements.map((st) =>
            editSettlementId === st.id ? (
              <View key={st.id} style={{ marginTop: 8, gap: spacing["2"] }}>
                <View style={styles.row}>
                  <TextInput style={styles.input} keyboardType="numeric" placeholder="Cash ₹" placeholderTextColor={colors.zinc600} value={sCash} onChangeText={setSCash} />
                  <TextInput style={styles.input} keyboardType="numeric" placeholder="UPI ₹" placeholderTextColor={colors.zinc600} value={sUpi} onChangeText={setSUpi} />
                </View>
                <Text variant="tiny" color={colors.zinc500}>
                  Received on — revenue books on this day, not today.
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.row}>
                    {getRecentDatesIST(14).map((d) => (
                      <Pressable
                        key={d}
                        onPress={() => setSDate(d)}
                        style={[styles.btn, sDate === d && styles.btnActive]}
                      >
                        <Text
                          variant="small"
                          color={sDate === d ? colors.emerald400 : colors.zinc400}
                        >
                          {shortDayLabelIST(d)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </ScrollView>
                <TextInput
                  style={styles.input}
                  placeholder="Note (optional)"
                  placeholderTextColor={colors.zinc600}
                  value={sNote}
                  onChangeText={setSNote}
                />
                <View style={styles.row}>
                  <Pressable disabled={busy} onPress={() => void saveSettlement()} style={styles.btn}>
                    <Text variant="small" color={colors.emerald400}>Save instalment</Text>
                  </Pressable>
                  <Pressable onPress={() => setEditSettlementId(null)} style={styles.btn}>
                    <Text variant="small" color={colors.zinc400}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    onPress={() => confirmRemoveSettlement(st.id, st.amount)}
                    style={styles.btn}
                  >
                    <Text variant="small" color={colors.destructive}>Remove</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                key={st.id}
                onPress={() => openSettlementEditor(st)}
                hitSlop={4}
                style={{ marginTop: 6 }}
              >
                <Text variant="small" color={colors.zinc400}>
                  {new Date(st.receivedAt).toLocaleDateString("en-IN", {
                    day: "numeric", month: "short", timeZone: "Asia/Kolkata",
                  })}
                  {" — "}
                  <Text variant="small" color={colors.zinc300}>
                    {formatRupees(st.amount)}
                  </Text>
                  {st.cashAmount > 0 && st.upiAmount > 0
                    ? ` (${formatRupees(st.cashAmount)} cash + ${formatRupees(st.upiAmount)} UPI)`
                    : st.cashAmount > 0
                      ? " cash"
                      : " UPI"}
                  {st.note ? ` · ${st.note}` : ""}
                  <Text variant="small" color={colors.zinc600}>{"  ·  tap to correct"}</Text>
                </Text>
              </Pressable>
            ),
          )}
          {due.dueAmount <= 0 ? null : collecting ? (
            <>
              <View style={styles.row}>
                <TextInput style={styles.input} placeholder="Cash ₹" keyboardType="numeric" placeholderTextColor={colors.zinc600} value={cash} onChangeText={setCash} />
                <TextInput style={styles.input} placeholder="UPI ₹" keyboardType="numeric" placeholderTextColor={colors.zinc600} value={upi} onChangeText={setUpi} />
              </View>
              <View style={styles.row}>
                <Pressable disabled={busy} onPress={settle} style={styles.btn}>
                  <Text variant="small" color={colors.emerald400}>Record payment</Text>
                </Pressable>
                <Pressable onPress={() => setCollecting(false)} style={styles.btn}>
                  <Text variant="small" color={colors.zinc400}>Cancel</Text>
                </Pressable>
                <Pressable onPress={() => { setCash(String(due.dueAmount)); setUpi(""); }} style={styles.btn}>
                  <Text variant="small" color={colors.zinc500}>Full in cash</Text>
                </Pressable>
              </View>
            </>
          ) : (
            <Pressable onPress={() => setCollecting(true)} style={[styles.btn, { marginTop: 8 }]}>
              <Text variant="small" color={colors.yellow400}>
                Collect {formatRupees(due.dueAmount)}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {error ? (
        <Text variant="small" color="#f87171">{error}</Text>
      ) : null}

      {/* EDIT ORDER ITEMS */}
      <View style={styles.card}>
        <Text variant="small" color={colors.zinc500}>EDIT ORDER ITEMS</Text>
        {editing ? (
          <>
            <Text variant="small" color={colors.zinc400}>
              Tap an item to add one to this order.
            </Text>
            <View style={styles.row}>
              {menu.map((mi) => (
                <Pressable
                  key={mi.id}
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    setError(null);
                    try {
                      await addOrderItems(order.id, [{ cafeItemId: mi.id, quantity: 1 }]);
                      await afterItemEdit();
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Could not add the item");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  style={styles.btn}
                >
                  <Text variant="small" color={colors.zinc300}>
                    + {mi.name}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text variant="small" color={colors.zinc400} style={{ marginTop: 8 }}>
              Remove a line:
            </Text>
            <View style={styles.row}>
              {order.items.map((i) => (
                <Pressable
                  key={i.id}
                  disabled={busy}
                  onPress={() => {
                    Alert.alert("Remove this line?", `${i.quantity}× ${i.itemName}`, [
                      { text: "Keep", style: "cancel" },
                      {
                        text: "Remove",
                        style: "destructive",
                        onPress: async () => {
                          setBusy(true);
                          try {
                            await cancelOrderItems(order.id, [i.id]);
                            await afterItemEdit();
                          } catch (e) {
                            setError(e instanceof Error ? e.message : "Could not remove");
                          } finally {
                            setBusy(false);
                          }
                        },
                      },
                    ]);
                  }}
                  style={styles.btn}
                >
                  <Text variant="small" color="#f87171">
                    − {i.quantity}× {i.itemName}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable onPress={() => setEditing(false)} style={[styles.btn, { marginTop: 8 }]}>
              <Text variant="small" color={colors.zinc400}>Done</Text>
            </Pressable>
          </>
        ) : (
          <Pressable onPress={() => setEditing(true)} style={styles.btn}>
            <Text variant="small" color="#7dd3fc">Edit items</Text>
          </Pressable>
        )}
      </View>

      {/* HISTORY */}
      <View style={styles.card}>
        <Text variant="small" color={colors.zinc500}>HISTORY</Text>
        {history.length === 0 ? (
          <Text variant="small" color={colors.zinc500}>No history yet</Text>
        ) : (
          history.map((h) => (
            <View key={h.id} style={{ marginTop: 6 }}>
              <Text variant="small" color={colors.zinc300}>
                {h.editType.replace(/_/g, " ").toLowerCase()}
                {h.previousAmount != null && h.newAmount != null
                  ? ` · ${formatRupees(h.previousAmount)} → ${formatRupees(h.newAmount)}`
                  : ""}
              </Text>
              <Text variant="small" color={colors.zinc500}>
                {h.adminUsername} ·{" "}
                {new Date(h.createdAt).toLocaleString("en-IN", {
                  day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
                  timeZone: "Asia/Kolkata",
                })}
                {h.note ? ` · ${h.note}` : ""}
              </Text>
            </View>
          ))
        )}
      </View>

      {/* ACTIONS */}
      <View style={styles.card}>
        <Text variant="small" color={colors.zinc500}>ACTIONS</Text>
        <View style={styles.row}>
        {next && (
          <Pressable disabled={busy} onPress={advance} style={styles.btn}>
            <Text variant="small" color={colors.emerald400}>Mark {next}</Text>
          </Pressable>
        )}
        {order.status !== "CANCELLED" && order.status !== "COMPLETED" && (
          <Pressable disabled={busy} onPress={cancel} style={styles.btn}>
            <Text variant="small" color="#f87171">Cancel order</Text>
          </Pressable>
        )}
          <Pressable onPress={() => navigation.goBack()} style={styles.btn}>
            <Text variant="small" color={colors.zinc400}>Back</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing["5"], gap: 12, paddingBottom: 40 },
  card: {
    gap: 6,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    padding: 14,
  },
  dueCard: { borderColor: "rgba(251,191,36,0.4)" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  totalRow: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8, marginTop: 4 },
  input: {
    flex: 1,
    minWidth: 100,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.inputBackground,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.foreground,
  },
  btn: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  // The day the order currently carries, so the chip row says which
  // one is selected rather than making the admin read the line above.
  btnActive: {
    borderColor: colors.emerald400,
    backgroundColor: "rgba(52,211,153,0.12)",
  },
});
