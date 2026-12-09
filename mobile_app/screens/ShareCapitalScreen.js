import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { shareCapitalService } from '../services/api';
import { colors } from '../constants/colors';
import { useAutoRefresh } from '../hooks/useAutoRefresh';

const TXN_COLORS = {
  deposit: colors.success,
  opening: colors.success,
  adjustment: colors.info,
  withdrawal: colors.brand,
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

export default function ShareCapitalScreen({ navigation }) {
  const [summary, setSummary] = useState(null);
  const [product, setProduct] = useState(null);
  const [products, setProducts] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [memberName, setMemberName] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const loadShareCapital = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const response = await shareCapitalService.getShareCapital();
      if (response.success) {
        setSummary(response.summary || null);
        setProduct(response.product || null);
        setProducts(response.products || []);
        setTransactions(response.transactions || []);
        setMemberName(response.member_name || '');
      } else {
        setError(response.error || 'Failed to load share capital.');
      }
    } catch (err) {
      setError(
        typeof err === 'string' ? err : err?.message || 'Could not load share capital.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadShareCapital(false);
  }, [loadShareCapital]);

  const autoRefreshCallback = useCallback(() => {
    loadShareCapital(false);
  }, [loadShareCapital]);
  useAutoRefresh(autoRefreshCallback, 30000);

  const renderTransaction = ({ item }) => {
    const toneColor = TXN_COLORS[item.transaction_type] || colors.textSecondary;
    const sign = item.is_credit ? '+' : '−';

    return (
      <View style={styles.txnRow}>
        <View style={[styles.txnIcon, { backgroundColor: `${toneColor}18` }]}>
          <Ionicons
            name={item.is_credit ? 'arrow-down' : 'arrow-up'}
            size={16}
            color={toneColor}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.txnTitle}>{item.transaction_type_display}</Text>
          <Text style={styles.txnMeta}>
            {formatDate(item.created_at)} · {item.transaction_number}
          </Text>
          {item.notes ? (
            <Text style={styles.txnNotes} numberOfLines={2}>
              {item.notes}
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.txnAmount, { color: toneColor }]}>
            {sign}
            {formatCurrency(item.amount)}
          </Text>
          <Text style={styles.txnBalance}>Bal {formatCurrency(item.balance_after)}</Text>
        </View>
      </View>
    );
  };

  const renderHeader = () => {
    const hasCapital = !!summary?.has_capital;
    const statusTone = hasCapital
      ? { bg: '#e6f4ea', text: colors.success, label: 'Paid-up' }
      : { bg: '#f1f5f9', text: colors.textSecondary, label: 'No capital' };

    return (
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
          <Text style={styles.headerEyebrow}>Member share capital</Text>
          <Text style={styles.headerTitle}>Share Capital</Text>
          <Text style={styles.headerSubtitle}>
            {memberName
              ? `Paid-up capital for ${memberName}.`
              : 'View your paid-up share capital and contribution history.'}
          </Text>
        </View>

        <View style={styles.balanceCard}>
          <View style={styles.balanceTop}>
            <View style={styles.balanceLabelRow}>
              <Ionicons name="diamond-outline" size={16} color={colors.brand} />
              <Text style={styles.balanceLabel}>Paid-up share capital</Text>
            </View>
            <View style={[styles.statusPill, { backgroundColor: statusTone.bg }]}>
              <Text style={[styles.statusPillText, { color: statusTone.text }]}>
                {statusTone.label}
              </Text>
            </View>
          </View>
          <Text style={styles.balanceValue}>
            {formatCurrency(summary?.share_capital)}
          </Text>
          {summary?.shares ? (
            <Text style={styles.balanceHint}>
              {summary.shares} share{parseFloat(summary.shares) === 1 ? '' : 's'}
              {product?.par_value ? ` at par ${formatCurrency(product.par_value)}` : ''}
            </Text>
          ) : (
            <Text style={styles.balanceHint}>
              Current paid-up balance for your membership
            </Text>
          )}
        </View>

        {product ? (
          <View style={styles.productCard}>
            <Text style={styles.productName}>{product.name}</Text>
            <View style={styles.productGrid}>
              <View style={styles.productCell}>
                <Text style={styles.productLabel}>Par value</Text>
                <Text style={styles.productValue}>{formatCurrency(product.par_value)}</Text>
              </View>
              <View style={styles.productCell}>
                <Text style={styles.productLabel}>Dividend</Text>
                <Text style={styles.productValue}>{product.dividend_rate_display}</Text>
              </View>
              <View style={styles.productCell}>
                <Text style={styles.productLabel}>Shares</Text>
                <Text style={styles.productValue}>
                  {product.min_shares}
                  {product.max_shares ? `–${product.max_shares}` : '+'}
                </Text>
              </View>
              <View style={styles.productCell}>
                <Text style={styles.productLabel}>Withdrawals</Text>
                <Text style={styles.productValue}>
                  {product.allows_withdrawal ? 'Allowed' : 'Locked'}
                </Text>
              </View>
            </View>
            {!product.allows_withdrawal ? (
              <View style={styles.lockBanner}>
                <Ionicons name="lock-closed-outline" size={14} color="#92400e" />
                <Text style={styles.lockBannerText}>
                  Share capital is locked for this product — contributions only.
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {(summary?.initial_capital_paid_up || summary?.date_joined) ? (
          <View style={styles.metaRow}>
            {summary?.initial_capital_paid_up ? (
              <View style={styles.metaCard}>
                <Text style={styles.metaLabel}>Initial paid-up</Text>
                <Text style={styles.metaValue}>
                  {formatCurrency(summary.initial_capital_paid_up)}
                </Text>
              </View>
            ) : null}
            {summary?.date_joined ? (
              <View style={styles.metaCard}>
                <Text style={styles.metaLabel}>Joined</Text>
                <Text style={styles.metaValue}>{formatDate(summary.date_joined)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>
          Contribution history
          {transactions.length ? ` · ${transactions.length}` : ''}
        </Text>
      </View>
    );
  };

  const renderFooter = () => {
    if (!products.length) return null;
    return (
      <View style={styles.productsBlock}>
        <Text style={styles.sectionTitle}>Share products</Text>
        {products.map((item) => (
          <View key={item.id} style={styles.catalogCard}>
            <Text style={styles.catalogName}>{item.name}</Text>
            <Text style={styles.catalogMeta}>
              Par {formatCurrency(item.par_value)} · Dividend {item.dividend_rate_display}
              {' · '}
              {item.allows_withdrawal ? 'Withdrawals allowed' : 'Locked'}
            </Text>
            {item.description ? (
              <Text style={styles.catalogDesc} numberOfLines={2}>
                {item.description}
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
        <Ionicons name="receipt-outline" size={48} color={colors.muted} />
        <Text style={styles.emptyTitle}>No share capital movements yet</Text>
        <Text style={styles.emptySubtitle}>
          When the cooperative posts contributions or adjustments, they will show here.
        </Text>
      </View>
    );
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.brand} />
        <Text style={styles.loadingText}>Loading share capital...</Text>
      </View>
    );
  }

  if (error && !summary) {
    return (
      <View style={styles.centered}>
        <Ionicons name="cloud-offline-outline" size={52} color={colors.muted} />
        <Text style={styles.emptyTitle}>Could not load share capital</Text>
        <Text style={styles.emptySubtitle}>{error}</Text>
        <TouchableOpacity
          style={styles.retryButton}
          onPress={() => loadShareCapital(false)}
          activeOpacity={0.7}
        >
          <Ionicons name="refresh-outline" size={18} color="#fff" />
          <Text style={styles.retryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={colors.brand} />
      <FlatList
        data={transactions}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderTransaction}
        ListHeaderComponent={renderHeader}
        ListFooterComponent={renderFooter}
        ListEmptyComponent={renderEmpty}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadShareCapital(true)}
            tintColor={colors.brand}
          />
        }
        showsVerticalScrollIndicator={false}
      />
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
  balanceCard: {
    marginTop: -14,
    marginHorizontal: 16,
    backgroundColor: colors.panel,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  balanceTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  balanceLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  balanceLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  balanceValue: {
    marginTop: 10,
    fontSize: 30,
    fontWeight: '800',
    color: colors.dark,
  },
  balanceHint: {
    marginTop: 6,
    fontSize: 13,
    color: colors.textSecondary,
  },
  productCard: {
    marginTop: 12,
    marginHorizontal: 16,
    backgroundColor: colors.panel,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  productName: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.dark,
    marginBottom: 12,
  },
  productGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  productCell: {
    width: '48%',
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 12,
  },
  productLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  productValue: {
    marginTop: 4,
    fontSize: 14,
    fontWeight: '700',
    color: colors.dark,
  },
  lockBanner: {
    marginTop: 12,
    backgroundColor: '#fff8e1',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  lockBannerText: {
    flex: 1,
    fontSize: 12,
    color: '#92400e',
    fontWeight: '600',
    lineHeight: 17,
  },
  metaRow: {
    marginTop: 12,
    marginHorizontal: 16,
    flexDirection: 'row',
    gap: 10,
  },
  metaCard: {
    flex: 1,
    backgroundColor: colors.panel,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  metaLabel: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  metaValue: {
    marginTop: 4,
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  sectionTitle: {
    marginTop: 18,
    marginBottom: 10,
    marginHorizontal: 16,
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  txnRow: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: colors.panel,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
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
  txnNotes: {
    marginTop: 4,
    fontSize: 11,
    color: colors.textMuted,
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
  productsBlock: {
    marginTop: 8,
    paddingBottom: 8,
  },
  catalogCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    backgroundColor: colors.panel,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  catalogName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.dark,
  },
  catalogMeta: {
    marginTop: 4,
    fontSize: 12,
    color: colors.textSecondary,
  },
  catalogDesc: {
    marginTop: 6,
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  emptyWrap: {
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingVertical: 36,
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
});
