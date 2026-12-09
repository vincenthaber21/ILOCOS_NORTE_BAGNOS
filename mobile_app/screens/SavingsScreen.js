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
import { savingsService } from '../services/api';
import { colors } from '../constants/colors';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'dormant', label: 'Dormant' },
  { id: 'matured', label: 'Matured' },
  { id: 'closed', label: 'Closed' },
];

const STATUS_COLORS = {
  active: { bg: '#e6f4ea', text: colors.success },
  dormant: { bg: '#fff8e1', text: '#b45309' },
  matured: { bg: '#e0f2fe', text: colors.info },
  closed: { bg: '#f1f5f9', text: colors.textSecondary },
};

const TXN_COLORS = {
  deposit: colors.success,
  opening: colors.success,
  interest: colors.info,
  adjustment: colors.info,
  withdrawal: colors.brand,
  penalty: colors.error,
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

export default function SavingsScreen({ navigation }) {
  const [accounts, setAccounts] = useState([]);
  const [products, setProducts] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  const loadSavings = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const response = await savingsService.getSavings();
      if (response.success) {
        setAccounts(response.accounts || []);
        setProducts(response.products || []);
        setSummary(response.summary || null);
      } else {
        setError(response.error || 'Failed to load savings.');
      }
    } catch (err) {
      setError(typeof err === 'string' ? err : err?.message || 'Could not load savings.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadSavings(false);
  }, [loadSavings]);

  const autoRefreshCallback = useCallback(() => {
    loadSavings(false);
  }, [loadSavings]);
  useAutoRefresh(autoRefreshCallback, 30000);

  const filteredAccounts = useMemo(() => {
    if (filter === 'all') return accounts;
    return accounts.filter((account) => account.status === filter);
  }, [accounts, filter]);

  const openAccountDetail = async (account) => {
    setSelectedAccount(account);
    setDetailLoading(true);
    setDetailError(null);
    try {
      const response = await savingsService.getSavingsDetail(account.id);
      if (response.success && response.account) {
        setSelectedAccount(response.account);
      } else {
        setDetailError(response.error || 'Could not load account details.');
      }
    } catch (err) {
      setDetailError(
        typeof err === 'string' ? err : err?.message || 'Could not load account details.'
      );
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    setSelectedAccount(null);
    setDetailError(null);
    setDetailLoading(false);
  };

  const renderAccountCard = ({ item }) => {
    const tone = STATUS_COLORS[item.status] || STATUS_COLORS.closed;
    const rateDisplay = item.interest?.effective_rate_display || `${item.product?.interest_rate || 0}%`;

    return (
      <TouchableOpacity
        style={styles.accountCard}
        activeOpacity={0.75}
        onPress={() => openAccountDetail(item)}
      >
        <View style={styles.accountTop}>
          <View style={styles.accountIconWrap}>
            <Ionicons name="wallet-outline" size={20} color={colors.brand} />
          </View>
          <View style={styles.accountTitleBlock}>
            <Text style={styles.accountProduct} numberOfLines={1}>
              {item.product?.name || 'Savings'}
            </Text>
            <Text style={styles.accountMeta} numberOfLines={1}>
              {item.account_number} · {rateDisplay} / yr
            </Text>
          </View>
          <View style={[styles.statusPill, { backgroundColor: tone.bg }]}>
            <Text style={[styles.statusPillText, { color: tone.text }]}>
              {item.status_display}
            </Text>
          </View>
        </View>

        <View style={styles.balanceBlock}>
          <Text style={styles.balanceLabel}>Current balance</Text>
          <Text style={styles.balanceValue}>{formatCurrency(item.balance)}</Text>
        </View>

        <View style={styles.accountFacts}>
          <View style={styles.factCol}>
            <Text style={styles.factLabel}>Opened</Text>
            <Text style={styles.factValue}>{formatDate(item.opened_at)}</Text>
          </View>
          <View style={styles.factCol}>
            <Text style={styles.factLabel}>Type</Text>
            <Text style={styles.factValue} numberOfLines={1}>
              {item.product?.product_type_display || '—'}
            </Text>
          </View>
          {item.maturity_date ? (
            <View style={styles.factCol}>
              <Text style={styles.factLabel}>Maturity</Text>
              <Text style={styles.factValue}>{formatDate(item.maturity_date)}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.accountFooter}>
          <Text style={styles.viewDetails}>View ledger</Text>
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
        <Text style={styles.headerEyebrow}>Member savings</Text>
        <Text style={styles.headerTitle}>Your Savings</Text>
        <Text style={styles.headerSubtitle}>
          See balances, interest, and recent deposits or withdrawals.
        </Text>
      </View>

      {summary ? (
        <View style={styles.summaryCard}>
          <View style={styles.summaryTop}>
            <Ionicons name="pie-chart-outline" size={18} color={colors.brand} />
            <Text style={styles.summaryTopLabel}>Total savings</Text>
          </View>
          <Text style={styles.summaryBalance}>{formatCurrency(summary.total_balance)}</Text>
          <View style={styles.summaryMetaRow}>
            <Text style={styles.summaryMeta}>
              {summary.active_count || 0} active
            </Text>
            <Text style={styles.summaryDot}>·</Text>
            <Text style={styles.summaryMeta}>
              {summary.total_accounts || 0} account{(summary.total_accounts || 0) === 1 ? '' : 's'}
            </Text>
          </View>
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
        {filter === 'all' ? 'Your accounts' : FILTERS.find((f) => f.id === filter)?.label || 'Accounts'}
        {filteredAccounts.length ? ` · ${filteredAccounts.length}` : ''}
      </Text>
    </View>
  );

  const renderFooter = () => {
    if (!products.length) return null;
    return (
      <View style={styles.productsBlock}>
        <Text style={styles.sectionTitle}>Available products</Text>
        {products.map((product) => (
          <View key={product.id} style={styles.productCard}>
            <Text style={styles.productName}>{product.name}</Text>
            <Text style={styles.productMeta}>
              {product.product_type_display}
              {product.term_months ? ` · ${product.term_months} months` : ''}
              {' · '}
              {product.allows_withdrawal ? 'Withdrawals allowed' : 'No withdrawals'}
            </Text>
            <Text style={styles.productRate}>
              Opening min {formatCurrency(product.min_opening_deposit)}
            </Text>
            {product.description ? (
              <Text style={styles.productDesc} numberOfLines={2}>
                {product.description}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    );
  };

  const renderEmpty = () => {
    if (loading) return null;
    return (
      <View style={styles.emptyWrap}>
        <Ionicons name="wallet-outline" size={52} color={colors.muted} />
        <Text style={styles.emptyTitle}>
          {filter === 'all' ? 'No savings accounts yet' : 'Nothing in this filter'}
        </Text>
        <Text style={styles.emptySubtitle}>
          {filter === 'all'
            ? 'Visit the cooperative desk to open a savings account. It will appear here.'
            : 'Try another filter to see your other accounts.'}
        </Text>
      </View>
    );
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.brand} />
        <Text style={styles.loadingText}>Loading your savings...</Text>
      </View>
    );
  }

  if (error && accounts.length === 0) {
    return (
      <View style={styles.centered}>
        <Ionicons name="cloud-offline-outline" size={52} color={colors.muted} />
        <Text style={styles.emptyTitle}>Could not load savings</Text>
        <Text style={styles.emptySubtitle}>{error}</Text>
        <TouchableOpacity
          style={styles.retryButton}
          onPress={() => loadSavings(false)}
          activeOpacity={0.7}
        >
          <Ionicons name="refresh-outline" size={18} color="#fff" />
          <Text style={styles.retryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const detailTone = selectedAccount
    ? STATUS_COLORS[selectedAccount.status] || STATUS_COLORS.closed
    : STATUS_COLORS.closed;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={colors.brand} />
      <FlatList
        data={filteredAccounts}
        keyExtractor={(item) => item.id}
        renderItem={renderAccountCard}
        ListHeaderComponent={renderHeader}
        ListFooterComponent={renderFooter}
        ListEmptyComponent={renderEmpty}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadSavings(true)}
            tintColor={colors.brand}
          />
        }
        showsVerticalScrollIndicator={false}
      />

      <Modal
        visible={!!selectedAccount}
        animationType="slide"
        transparent
        onRequestClose={closeDetail}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetEyebrow}>Savings account</Text>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  {selectedAccount?.product?.name || 'Savings'}
                </Text>
                <Text style={styles.sheetAccountNo}>
                  {selectedAccount?.account_number || ''}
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
            ) : selectedAccount ? (
              <ScrollView
                style={styles.sheetBody}
                contentContainerStyle={styles.sheetBodyContent}
                showsVerticalScrollIndicator={false}
              >
                <View
                  style={[
                    styles.statusPill,
                    styles.statusPillLarge,
                    { backgroundColor: detailTone.bg },
                  ]}
                >
                  <Text style={[styles.statusPillText, { color: detailTone.text }]}>
                    {selectedAccount.status_display}
                  </Text>
                </View>

                <View style={styles.detailBalanceCard}>
                  <Text style={styles.detailBalanceLabel}>Current balance</Text>
                  <Text style={styles.detailBalanceValue}>
                    {formatCurrency(selectedAccount.balance)}
                  </Text>
                </View>

                <View style={styles.detailGrid}>
                  <View style={styles.detailCell}>
                    <Text style={styles.detailLabel}>Opened</Text>
                    <Text style={styles.detailValue}>
                      {formatDate(selectedAccount.opened_at)}
                    </Text>
                  </View>
                  <View style={styles.detailCell}>
                    <Text style={styles.detailLabel}>Interest</Text>
                    <Text style={styles.detailValue}>
                      {selectedAccount.interest?.effective_rate_display || '—'} / yr
                    </Text>
                  </View>
                  {selectedAccount.maturity_date ? (
                    <View style={styles.detailCell}>
                      <Text style={styles.detailLabel}>Maturity</Text>
                      <Text style={styles.detailValue}>
                        {formatDate(selectedAccount.maturity_date)}
                      </Text>
                    </View>
                  ) : null}
                  {selectedAccount.interest?.next_credit_on ? (
                    <View style={styles.detailCell}>
                      <Text style={styles.detailLabel}>Next interest</Text>
                      <Text style={styles.detailValue}>
                        {formatDate(selectedAccount.interest.next_credit_on)}
                      </Text>
                    </View>
                  ) : null}
                  {selectedAccount.interest?.estimated_interest ? (
                    <View style={styles.detailCell}>
                      <Text style={styles.detailLabel}>Est. monthly interest</Text>
                      <Text style={styles.detailValue}>
                        {formatCurrency(selectedAccount.interest.estimated_interest)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.sectionBlock}>
                  <Text style={styles.blockTitle}>Recent activity</Text>
                  {selectedAccount.transactions?.length ? (
                    selectedAccount.transactions.map((txn) => {
                      const toneColor = TXN_COLORS[txn.transaction_type] || colors.textSecondary;
                      const sign = txn.is_credit ? '+' : '−';
                      return (
                        <View key={`${txn.id}`} style={styles.txnRow}>
                          <View
                            style={[
                              styles.txnIcon,
                              { backgroundColor: `${toneColor}18` },
                            ]}
                          >
                            <Ionicons
                              name={txn.is_credit ? 'arrow-down' : 'arrow-up'}
                              size={16}
                              color={toneColor}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.txnTitle}>
                              {txn.transaction_type_display}
                            </Text>
                            <Text style={styles.txnMeta}>
                              {formatDate(txn.created_at)} · {txn.reference}
                            </Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={[styles.txnAmount, { color: toneColor }]}>
                              {sign}
                              {formatCurrency(txn.amount)}
                            </Text>
                            <Text style={styles.txnBalance}>
                              Bal {formatCurrency(txn.balance_after)}
                            </Text>
                          </View>
                        </View>
                      );
                    })
                  ) : (
                    <Text style={styles.emptySubtitle}>No transactions yet.</Text>
                  )}
                </View>
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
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
  summaryCard: {
    marginTop: -14,
    marginHorizontal: 16,
    backgroundColor: colors.panel,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  summaryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  summaryTopLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  summaryBalance: {
    marginTop: 8,
    fontSize: 28,
    fontWeight: '800',
    color: colors.dark,
  },
  summaryMetaRow: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  summaryDot: {
    color: colors.muted,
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
  accountCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    backgroundColor: colors.panel,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  accountTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  accountIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountTitleBlock: {
    flex: 1,
  },
  accountProduct: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.dark,
  },
  accountMeta: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: 110,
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
  balanceBlock: {
    marginTop: 14,
  },
  balanceLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  balanceValue: {
    marginTop: 4,
    fontSize: 24,
    fontWeight: '800',
    color: colors.dark,
  },
  accountFacts: {
    marginTop: 12,
    flexDirection: 'row',
    gap: 10,
  },
  factCol: {
    flex: 1,
  },
  factLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
  },
  factValue: {
    marginTop: 2,
    fontSize: 13,
    fontWeight: '700',
    color: colors.dark,
  },
  accountFooter: {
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
  productsBlock: {
    marginTop: 8,
    paddingBottom: 8,
  },
  productCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: colors.panel,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  productName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  productMeta: {
    marginTop: 4,
    fontSize: 12,
    color: colors.textSecondary,
  },
  productRate: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: '600',
    color: colors.dark,
  },
  productDesc: {
    marginTop: 6,
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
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
  sheetAccountNo: {
    marginTop: 2,
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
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
  detailBalanceCard: {
    backgroundColor: '#fef2f2',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  detailBalanceLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  detailBalanceValue: {
    marginTop: 4,
    fontSize: 26,
    fontWeight: '800',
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
    fontSize: 14,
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
  txnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  txnIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txnTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.dark,
  },
  txnMeta: {
    marginTop: 2,
    fontSize: 11,
    color: colors.textSecondary,
  },
  txnAmount: {
    fontSize: 14,
    fontWeight: '800',
  },
  txnBalance: {
    marginTop: 2,
    fontSize: 11,
    color: colors.textSecondary,
  },
});
