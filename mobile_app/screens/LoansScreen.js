import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Modal,
  ScrollView,
  StatusBar,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { loanService } from '../services/api';
import { colors } from '../constants/colors';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'pending', label: 'In process' },
  { id: 'paid', label: 'Paid' },
];

const STATUS_COLORS = {
  active: { bg: '#e6f4ea', text: colors.success },
  pending: { bg: '#fff8e1', text: '#b45309' },
  paid: { bg: '#e0f2fe', text: colors.info },
  closed: { bg: '#fdecea', text: colors.error },
};

const formatCurrency = (amount) => {
  const num = parseFloat(amount || 0);
  return `₱${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const formatDate = (dateString) => {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const formatDateTime = (dateString) => {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const progressRatio = (paid, obligation) => {
  const p = parseFloat(paid || 0);
  const o = parseFloat(obligation || 0);
  if (!o || o <= 0) return 0;
  return Math.max(0, Math.min(1, p / o));
};

export default function LoansScreen({ navigation }) {
  const [loans, setLoans] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [selectedReceipt, setSelectedReceipt] = useState(null);

  const loadLoans = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const response = await loanService.getLoans();
      if (response.success) {
        setLoans(response.loans || []);
        setSummary(response.summary || null);
      } else {
        setError(response.error || 'Failed to load loans.');
      }
    } catch (err) {
      setError(typeof err === 'string' ? err : err?.message || 'Could not load loans.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadLoans(false);
  }, [loadLoans]);

  const autoRefreshCallback = useCallback(() => {
    loadLoans(false);
  }, [loadLoans]);
  useAutoRefresh(autoRefreshCallback, 30000);

  const filteredLoans = useMemo(() => {
    if (filter === 'all') return loans;
    return loans.filter((loan) => loan.status_bucket === filter);
  }, [loans, filter]);

  const openLoanDetail = async (loan) => {
    setSelectedLoan(loan);
    setDetailLoading(true);
    setDetailError(null);
    try {
      const response = await loanService.getLoanDetail(loan.id);
      if (response.success && response.loan) {
        setSelectedLoan(response.loan);
      } else {
        setDetailError(response.error || 'Could not load loan details.');
      }
    } catch (err) {
      setDetailError(typeof err === 'string' ? err : err?.message || 'Could not load loan details.');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    setSelectedLoan(null);
    setDetailError(null);
    setDetailLoading(false);
    setSelectedReceipt(null);
  };

  const openPaymentReceipt = (payment) => {
    setSelectedReceipt({
      ...payment,
      product_name: selectedLoan?.product_name || payment?.receipt?.loan_product || 'Loan',
    });
  };

  const closePaymentReceipt = () => {
    setSelectedReceipt(null);
  };

  const renderLoanCard = ({ item }) => {
    const tone = STATUS_COLORS[item.status_bucket] || STATUS_COLORS.pending;
    const ratio = progressRatio(item.total_paid, item.total_obligation);
    const showProgress = item.show_financials && parseFloat(item.total_obligation || 0) > 0;

    return (
      <TouchableOpacity
        style={styles.loanCard}
        activeOpacity={0.75}
        onPress={() => openLoanDetail(item)}
      >
        <View style={styles.loanCardTop}>
          <View style={styles.loanIconWrap}>
            <Ionicons name="cash-outline" size={20} color={colors.brand} />
          </View>
          <View style={styles.loanCardTitleBlock}>
            <Text style={styles.loanProduct} numberOfLines={1}>
              {item.product_name}
            </Text>
            <Text style={styles.loanMeta}>
              {item.term_months} mo · {formatDate(item.submitted_at || item.created_at)}
            </Text>
          </View>
          <View style={[styles.statusPill, { backgroundColor: tone.bg }]}>
            <Text style={[styles.statusPillText, { color: tone.text }]}>
              {item.status_display}
            </Text>
          </View>
        </View>

        <View style={styles.loanAmountRow}>
          <View style={styles.loanAmountCol}>
            <Text style={styles.loanAmountLabel}>Loan amount</Text>
            <Text style={styles.loanAmountValue}>
              {formatCurrency(item.amount_requested)}
            </Text>
          </View>
          {item.show_financials ? (
            <View style={styles.loanAmountCol}>
              <Text style={styles.loanAmountLabel}>Still owed</Text>
              <Text style={[styles.loanAmountValue, styles.loanOutstanding]}>
                {formatCurrency(item.outstanding_balance)}
              </Text>
            </View>
          ) : (
            <View style={styles.loanAmountCol}>
              <Text style={styles.loanAmountLabel}>Current step</Text>
              <Text style={styles.loanStepValue} numberOfLines={1}>
                {item.current_step}
              </Text>
            </View>
          )}
        </View>

        {showProgress ? (
          <View style={styles.progressBlock}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.round(ratio * 100)}%` }]} />
            </View>
            <View style={styles.progressLabels}>
              <Text style={styles.progressText}>
                Paid {formatCurrency(item.total_paid)}
              </Text>
              <Text style={styles.progressText}>
                {Math.round(ratio * 100)}%
              </Text>
            </View>
          </View>
        ) : null}

        <View style={styles.loanCardFooter}>
          <Text style={styles.viewDetails}>View details</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.brand} />
        </View>
      </TouchableOpacity>
    );
  };

  const renderHeader = () => (
    <View>
      <View style={styles.header}>
        {navigation?.canGoBack?.() ? (
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => navigation.goBack()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="chevron-back" size={22} color="#fff" />
            <Text style={styles.backLabel}>Others</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={styles.headerEyebrow}>Member loans</Text>
        <Text style={styles.headerTitle}>Your Loans</Text>
        <Text style={styles.headerSubtitle}>
          Track applications, balances, and payments in one place.
        </Text>
      </View>

      {summary ? (
        <View style={styles.summaryRow}>
          <View style={styles.summaryCard}>
            <Text style={styles.summaryValue}>{summary.active_count || 0}</Text>
            <Text style={styles.summaryLabel}>Active</Text>
          </View>
          <View style={styles.summaryCard}>
            <Text style={styles.summaryValue}>{summary.pending_count || 0}</Text>
            <Text style={styles.summaryLabel}>In process</Text>
          </View>
          <View style={[styles.summaryCard, styles.summaryCardWide]}>
            <Text style={[styles.summaryValue, styles.summaryMoney]} numberOfLines={1}>
              {formatCurrency(summary.total_outstanding)}
            </Text>
            <Text style={styles.summaryLabel}>Outstanding</Text>
          </View>
        </View>
      ) : null}

      {summary ? (
        <View style={styles.paidBanner}>
          <Ionicons name="checkmark-circle-outline" size={18} color={colors.success} />
          <Text style={styles.paidBannerText}>
            Total paid across all loans: {formatCurrency(summary.total_paid)}
          </Text>
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {FILTERS.map((item) => {
          const active = filter === item.id;
          return (
            <TouchableOpacity
              key={item.id}
              style={[styles.filterChip, active && styles.filterChipActive]}
              onPress={() => setFilter(item.id)}
              activeOpacity={0.7}
            >
              <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <Text style={styles.sectionTitle}>
        {filter === 'all' ? 'All loans' : FILTERS.find((f) => f.id === filter)?.label || 'Loans'}
        {filteredLoans.length ? ` · ${filteredLoans.length}` : ''}
      </Text>
    </View>
  );

  const renderEmpty = () => {
    if (loading) return null;
    return (
      <View style={styles.emptyWrap}>
        <Ionicons name="wallet-outline" size={52} color={colors.muted} />
        <Text style={styles.emptyTitle}>
          {filter === 'all' ? 'No loans yet' : 'Nothing in this filter'}
        </Text>
        <Text style={styles.emptySubtitle}>
          {filter === 'all'
            ? 'When you apply for a loan at the cooperative, it will show up here.'
            : 'Try another filter to see your other loans.'}
        </Text>
      </View>
    );
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.brand} />
        <Text style={styles.loadingText}>Loading your loans...</Text>
      </View>
    );
  }

  if (error && loans.length === 0) {
    return (
      <View style={styles.centered}>
        <Ionicons name="cloud-offline-outline" size={52} color={colors.muted} />
        <Text style={styles.emptyTitle}>Could not load loans</Text>
        <Text style={styles.emptySubtitle}>{error}</Text>
        <TouchableOpacity
          style={styles.retryButton}
          onPress={() => loadLoans(false)}
          activeOpacity={0.7}
        >
          <Ionicons name="refresh-outline" size={18} color="#fff" />
          <Text style={styles.retryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const detailTone = selectedLoan
    ? STATUS_COLORS[selectedLoan.status_bucket] || STATUS_COLORS.pending
    : STATUS_COLORS.pending;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={colors.brand} />
      <FlatList
        data={filteredLoans}
        keyExtractor={(item) => item.id}
        renderItem={renderLoanCard}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={renderEmpty}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadLoans(true)}
            tintColor={colors.brand}
          />
        }
        showsVerticalScrollIndicator={false}
      />

      <Modal
        visible={!!selectedLoan}
        animationType="slide"
        transparent
        onRequestClose={closeDetail}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetEyebrow}>Loan details</Text>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  {selectedLoan?.product_name || 'Loan'}
                </Text>
              </View>
              <TouchableOpacity onPress={closeDetail} style={styles.sheetClose}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {detailLoading ? (
              <View style={styles.detailLoading}>
                <ActivityIndicator color={colors.brand} />
                <Text style={styles.loadingText}>Loading details...</Text>
              </View>
            ) : detailError ? (
              <View style={styles.detailLoading}>
                <Text style={styles.emptySubtitle}>{detailError}</Text>
              </View>
            ) : selectedLoan ? (
              <ScrollView
                style={styles.sheetBody}
                contentContainerStyle={styles.sheetBodyContent}
                showsVerticalScrollIndicator={false}
              >
                <View style={[styles.statusPill, styles.statusPillLarge, { backgroundColor: detailTone.bg }]}>
                  <Text style={[styles.statusPillText, { color: detailTone.text }]}>
                    {selectedLoan.status_display}
                  </Text>
                </View>

                {selectedLoan.status_guidance ? (
                  <View style={styles.guidanceCard}>
                    <Text style={styles.guidanceTitle}>{selectedLoan.status_guidance.title}</Text>
                    <Text style={styles.guidanceBody}>{selectedLoan.status_guidance.body}</Text>
                    {selectedLoan.status_guidance.next_step ? (
                      <Text style={styles.guidanceNext}>
                        Next: {selectedLoan.status_guidance.next_step}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                <View style={styles.detailGrid}>
                  <View style={styles.detailCell}>
                    <Text style={styles.detailLabel}>Amount</Text>
                    <Text style={styles.detailValue}>
                      {formatCurrency(selectedLoan.amount_requested)}
                    </Text>
                  </View>
                  <View style={styles.detailCell}>
                    <Text style={styles.detailLabel}>Term</Text>
                    <Text style={styles.detailValue}>{selectedLoan.term_months} months</Text>
                  </View>
                  {selectedLoan.show_financials ? (
                    <>
                      <View style={styles.detailCell}>
                        <Text style={styles.detailLabel}>Outstanding</Text>
                        <Text style={[styles.detailValue, styles.loanOutstanding]}>
                          {formatCurrency(selectedLoan.outstanding_balance)}
                        </Text>
                      </View>
                      <View style={styles.detailCell}>
                        <Text style={styles.detailLabel}>Total paid</Text>
                        <Text style={styles.detailValue}>
                          {formatCurrency(selectedLoan.total_paid)}
                        </Text>
                      </View>
                      {selectedLoan.monthly_payment ? (
                        <View style={styles.detailCell}>
                          <Text style={styles.detailLabel}>Est. monthly</Text>
                          <Text style={styles.detailValue}>
                            {formatCurrency(selectedLoan.monthly_payment)}
                          </Text>
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <View style={styles.detailCell}>
                      <Text style={styles.detailLabel}>Current step</Text>
                      <Text style={styles.detailValue}>{selectedLoan.current_step}</Text>
                    </View>
                  )}
                </View>

                {selectedLoan.payments?.length ? (
                  <View style={styles.sectionBlock}>
                    <Text style={styles.blockTitle}>Payments</Text>
                    <Text style={styles.paymentsHint}>Tap a payment to view its official receipt.</Text>
                    {selectedLoan.payments.map((payment) => (
                      <TouchableOpacity
                        key={`${payment.id}`}
                        style={styles.paymentRow}
                        activeOpacity={0.7}
                        onPress={() => openPaymentReceipt(payment)}
                      >
                        <View style={styles.paymentIconWrap}>
                          <Ionicons name="receipt-outline" size={18} color={colors.brand} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.scheduleTitle}>
                            {formatCurrency(payment.amount_paid)}
                          </Text>
                          <Text style={styles.scheduleMeta}>
                            {formatDate(payment.payment_date)} · {payment.payment_method}
                          </Text>
                          {payment.or_number ? (
                            <Text style={styles.scheduleMeta}>OR {payment.or_number}</Text>
                          ) : null}
                        </View>
                        <View style={styles.paymentRight}>
                          <Text style={styles.paymentApplied}>{payment.applied_to}</Text>
                          <Text style={styles.viewReceiptLink}>View receipt</Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : (
                  <View style={styles.sectionBlock}>
                    <Text style={styles.blockTitle}>Payments</Text>
                    <Text style={styles.emptySubtitle}>No payments recorded yet.</Text>
                  </View>
                )}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!selectedReceipt}
        animationType="slide"
        transparent
        onRequestClose={closePaymentReceipt}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.receiptSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetEyebrow}>Official receipt</Text>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  Payment receipt
                </Text>
              </View>
              <TouchableOpacity onPress={closePaymentReceipt} style={styles.sheetClose}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {selectedReceipt ? (
              <ScrollView
                style={styles.sheetBody}
                contentContainerStyle={styles.sheetBodyContent}
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.receiptCard}>
                  <View style={styles.receiptBrandRow}>
                    <View style={styles.receiptBrandIcon}>
                      <Ionicons name="shield-checkmark" size={22} color={colors.brand} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.receiptBrandTitle}>Loan Payment Official Receipt</Text>
                      <Text style={styles.receiptBrandSub}>
                        {selectedReceipt.product_name || selectedReceipt.receipt?.loan_product || 'Member loan'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.orBadge}>
                    <Text style={styles.orBadgeLabel}>OR number</Text>
                    <Text style={styles.orBadgeValue}>
                      {selectedReceipt.or_number || 'Pending assignment'}
                    </Text>
                  </View>

                  <View style={styles.receiptAmountBlock}>
                    <Text style={styles.receiptAmountLabel}>Amount paid</Text>
                    <Text style={styles.receiptAmountValue}>
                      {formatCurrency(selectedReceipt.amount_paid)}
                    </Text>
                  </View>

                  <View style={styles.receiptSection}>
                    <Text style={styles.receiptSectionTitle}>Payment details</Text>
                    <ReceiptRow label="Date / time" value={formatDateTime(selectedReceipt.payment_date)} />
                    <ReceiptRow label="Payment method" value={selectedReceipt.payment_method || '—'} />
                    <ReceiptRow label="Applied to" value={selectedReceipt.applied_to || 'General payment'} />
                    <ReceiptRow
                      label="Collected by"
                      value={selectedReceipt.collected_by || '—'}
                    />
                    {selectedReceipt.remarks ? (
                      <ReceiptRow label="Remarks" value={selectedReceipt.remarks} />
                    ) : null}
                  </View>

                  {selectedReceipt.receipt ? (
                    <>
                      <View style={styles.receiptSection}>
                        <Text style={styles.receiptSectionTitle}>Loan terms</Text>
                        <ReceiptRow
                          label="Loan principal"
                          value={formatCurrency(selectedReceipt.receipt.loan_principal)}
                        />
                        <ReceiptRow
                          label="Repayment term"
                          value={`${selectedReceipt.receipt.loan_term_months || '—'} months`}
                        />
                        <ReceiptRow
                          label="Monthly interest"
                          value={`${selectedReceipt.receipt.monthly_interest_rate_percent || '0'}%`}
                        />
                        <ReceiptRow
                          label="Grace period"
                          value={
                            selectedReceipt.receipt.grace_period_days
                              ? `${selectedReceipt.receipt.grace_period_days} days`
                              : 'None'
                          }
                        />
                      </View>

                      {selectedReceipt.receipt.has_interest_period ? (
                        <View style={styles.receiptSection}>
                          <Text style={styles.receiptSectionTitle}>Interest period</Text>
                          <ReceiptRow
                            label="From"
                            value={formatDate(selectedReceipt.receipt.usable_from)}
                          />
                          <ReceiptRow
                            label="To"
                            value={formatDate(selectedReceipt.receipt.usable_to)}
                          />
                          <ReceiptRow
                            label="Usable days"
                            value={`${selectedReceipt.receipt.usable_days || 0}`}
                          />
                          <ReceiptRow
                            label="Interest / day"
                            value={formatCurrency(selectedReceipt.receipt.interest_per_day)}
                          />
                          <ReceiptRow
                            label="Period interest"
                            value={formatCurrency(selectedReceipt.receipt.period_interest)}
                          />
                        </View>
                      ) : null}

                      <View style={styles.receiptSection}>
                        <Text style={styles.receiptSectionTitle}>Balance after this payment</Text>
                        <ReceiptRow
                          label="Outstanding before"
                          value={formatCurrency(selectedReceipt.receipt.outstanding_before)}
                        />
                        <ReceiptRow
                          label="Outstanding after"
                          value={formatCurrency(selectedReceipt.receipt.outstanding_after)}
                          emphasize
                        />
                        <ReceiptRow
                          label="Cumulative paid"
                          value={formatCurrency(selectedReceipt.receipt.cumulative_paid)}
                        />
                        <ReceiptRow
                          label="Cumulative interest"
                          value={formatCurrency(selectedReceipt.receipt.cumulative_interest)}
                        />
                      </View>
                    </>
                  ) : null}

                  <Text style={styles.receiptFooterNote}>
                    This official receipt is issued for your records. Keep the OR number for
                    reference at the cooperative office.
                  </Text>
                </View>
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function ReceiptRow({ label, value, emphasize = false }) {
  return (
    <View style={styles.receiptRow}>
      <Text style={styles.receiptRowLabel}>{label}</Text>
      <Text style={[styles.receiptRowValue, emphasize && styles.receiptRowValueEmphasize]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    paddingHorizontal: 28,
  },
  loadingText: {
    marginTop: 12,
    color: colors.textSecondary,
    fontSize: 14,
  },
  listContent: {
    paddingBottom: 28,
  },
  header: {
    backgroundColor: colors.brand,
    paddingTop: 54,
    paddingHorizontal: 20,
    paddingBottom: 22,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginBottom: 10,
    marginLeft: -4,
  },
  backLabel: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
    marginLeft: 2,
  },
  headerEyebrow: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  headerTitle: {
    color: '#fff',
    fontSize: 28,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 14,
    marginTop: 6,
    lineHeight: 20,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    marginTop: -14,
  },
  summaryCard: {
    flex: 1,
    backgroundColor: colors.panel,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  summaryCardWide: {
    flex: 1.4,
  },
  summaryValue: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.dark,
  },
  summaryMoney: {
    fontSize: 15,
  },
  summaryLabel: {
    marginTop: 4,
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  paidBanner: {
    marginTop: 12,
    marginHorizontal: 16,
    backgroundColor: '#e6f4ea',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  paidBannerText: {
    flex: 1,
    color: '#166534',
    fontSize: 13,
    fontWeight: '600',
  },
  filterRow: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: {
    backgroundColor: colors.brand,
    borderColor: colors.brand,
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterChipTextActive: {
    color: '#fff',
  },
  sectionTitle: {
    marginTop: 14,
    marginBottom: 10,
    marginHorizontal: 16,
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  loanCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: colors.panel,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  loanCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  loanIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loanCardTitleBlock: {
    flex: 1,
  },
  loanProduct: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.dark,
  },
  loanMeta: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: 120,
  },
  statusPillLarge: {
    alignSelf: 'flex-start',
    marginBottom: 12,
    maxWidth: '100%',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  loanAmountRow: {
    flexDirection: 'row',
    marginTop: 14,
    gap: 12,
  },
  loanAmountCol: {
    flex: 1,
  },
  loanAmountLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  loanAmountValue: {
    marginTop: 4,
    fontSize: 18,
    fontWeight: '800',
    color: colors.dark,
  },
  loanOutstanding: {
    color: colors.brand,
  },
  loanStepValue: {
    marginTop: 4,
    fontSize: 14,
    fontWeight: '700',
    color: colors.dark,
  },
  progressBlock: {
    marginTop: 14,
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.success,
    borderRadius: 999,
  },
  progressLabels: {
    marginTop: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  loanCardFooter: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewDetails: {
    color: colors.brand,
    fontWeight: '700',
    fontSize: 13,
  },
  emptyWrap: {
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingVertical: 40,
  },
  emptyTitle: {
    marginTop: 12,
    fontSize: 17,
    fontWeight: '700',
    color: colors.dark,
    textAlign: 'center',
  },
  emptySubtitle: {
    marginTop: 6,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryButton: {
    marginTop: 16,
    backgroundColor: colors.brand,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  retryButtonText: {
    color: '#fff',
    fontWeight: '700',
  },
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.panel,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '92%',
    minHeight: '55%',
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: '#cbd5e1',
    marginTop: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 10,
  },
  sheetEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  sheetTitle: {
    marginTop: 2,
    fontSize: 20,
    fontWeight: '800',
    color: colors.dark,
  },
  sheetClose: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: {
    flexGrow: 0,
  },
  sheetBodyContent: {
    paddingHorizontal: 18,
    paddingBottom: 28,
  },
  detailLoading: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  guidanceCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  guidanceTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  guidanceBody: {
    marginTop: 6,
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  guidanceNext: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: colors.brand,
  },
  detailGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 8,
  },
  detailCell: {
    width: '48%',
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 12,
  },
  detailLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  detailValue: {
    marginTop: 4,
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  sectionBlock: {
    marginTop: 16,
  },
  blockTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.dark,
    marginBottom: 10,
  },
  scheduleTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.dark,
  },
  scheduleMeta: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
  },
  paymentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    gap: 10,
  },
  paymentsHint: {
    marginTop: -4,
    marginBottom: 8,
    fontSize: 12,
    color: colors.textSecondary,
  },
  paymentIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  paymentRight: {
    alignItems: 'flex-end',
    maxWidth: 120,
    gap: 4,
  },
  paymentApplied: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
    textAlign: 'right',
  },
  viewReceiptLink: {
    fontSize: 11,
    color: colors.brand,
    fontWeight: '700',
  },
  receiptSheet: {
    backgroundColor: colors.panel,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '94%',
    minHeight: '70%',
  },
  receiptCard: {
    backgroundColor: colors.background,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  receiptBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  receiptBrandIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptBrandTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.dark,
  },
  receiptBrandSub: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
  },
  orBadge: {
    backgroundColor: '#fff7ed',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#fed7aa',
    marginBottom: 14,
  },
  orBadgeLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#9a3412',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  orBadgeValue: {
    marginTop: 4,
    fontSize: 16,
    fontWeight: '800',
    color: colors.dark,
    fontVariant: ['tabular-nums'],
  },
  receiptAmountBlock: {
    alignItems: 'center',
    paddingVertical: 14,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: '#e6f4ea',
  },
  receiptAmountLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#166534',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  receiptAmountValue: {
    marginTop: 4,
    fontSize: 28,
    fontWeight: '800',
    color: '#166534',
  },
  receiptSection: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  receiptSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.dark,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 6,
  },
  receiptRowLabel: {
    fontSize: 13,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  receiptRowValue: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.dark,
    textAlign: 'right',
    flex: 1,
  },
  receiptRowValueEmphasize: {
    color: colors.brand,
    fontWeight: '800',
  },
  receiptFooterNote: {
    marginTop: 16,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
