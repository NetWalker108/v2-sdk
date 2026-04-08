/**
 * Query historical protocol fees from the Clober V2 subgraph on Base.
 * Fetches cloberDayDatas with protocolFeesUSD, volumeUSD per token per day,
 * and computes quarterly totals for the ETH-USDC pair.
 */

import axios from 'axios'

const SUBGRAPH_URL =
  'https://api.goldsky.com/api/public/project_clsljw95chutg01w45cio46j0/subgraphs/v2-subgraph-base/latest/gn'
const FALLBACK_URL =
  'https://api.subgraph.ormilabs.com/api/public/27ad58eb-e12c-4b7b-8df8-0560d8e26b37/subgraphs/v2-subgraph-base/latest/gn'

const ETH_ADDR = '0x0000000000000000000000000000000000000000'
const USDC_ADDR = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'

interface TokenDayData {
  volumeUSD: string
  totalValueLockedUSD: string
  protocolFeesUSD: string
  liquidityVaultProtocolFeeUSD: string
  routerGatewayProtocolFeeUSD: string
  token: {
    id: string
    name: string
    symbol: string
    decimals: string
    priceUSD: string
  }
}

interface CloberDayData {
  date: number
  walletCount: string
  tokenDayData: TokenDayData[]
}

const QUERY = `query getDailyCloberSnapshot {
  cloberDayDatas(first: 1000, orderBy: date, orderDirection: desc) {
    date
    walletCount
    tokenDayData {
      volumeUSD
      totalValueLockedUSD
      protocolFeesUSD
      liquidityVaultProtocolFeeUSD
      routerGatewayProtocolFeeUSD
      token { id name symbol decimals priceUSD }
    }
  }
}`

async function querySubgraph(url: string): Promise<CloberDayData[] | null> {
  try {
    const res = await axios.post(
      url,
      { query: QUERY, variables: {}, operationName: 'getDailyCloberSnapshot' },
      { timeout: 15000, validateStatus: () => true },
    )
    if (res.data?.data?.cloberDayDatas) {
      return res.data.data.cloberDayDatas
    }
    console.error('Subgraph response error:', JSON.stringify(res.data?.errors || res.status))
    return null
  } catch (e: any) {
    console.error(`Subgraph request failed: ${e.message}`)
    return null
  }
}

function formatDate(unixTs: number): string {
  return new Date(unixTs * 1000).toISOString().split('T')[0]
}

function getQuarter(unixTs: number): string {
  const d = new Date(unixTs * 1000)
  const q = Math.ceil((d.getMonth() + 1) / 3)
  return `${d.getFullYear()}-Q${q}`
}

async function main() {
  console.log('Querying Clober V2 subgraph for Base protocol analytics...\n')

  let data = await querySubgraph(SUBGRAPH_URL)
  if (!data) {
    console.log('Primary subgraph failed, trying fallback...')
    data = await querySubgraph(FALLBACK_URL)
  }
  if (!data) {
    console.error('Both subgraph endpoints unreachable. Cannot fetch historical fee data.')
    process.exit(1)
  }

  console.log(`Fetched ${data.length} daily snapshots.\n`)

  // Sort ascending by date
  data.sort((a, b) => a.date - b.date)

  const earliest = data[0]
  const latest = data[data.length - 1]
  console.log(`Date range: ${formatDate(earliest.date)} to ${formatDate(latest.date)}`)

  // ── Aggregate by quarter ──────────────────────────────────────────────────

  interface QuarterStats {
    totalVolumeUSD: number
    totalProtocolFeesUSD: number
    totalLVProtocolFeeUSD: number
    totalRouterFeeUSD: number
    ethVolumeUSD: number
    usdcVolumeUSD: number
    ethFeesUSD: number
    usdcFeesUSD: number
    days: number
  }

  const quarters: Record<string, QuarterStats> = {}

  for (const day of data) {
    const q = getQuarter(day.date)
    if (!quarters[q]) {
      quarters[q] = {
        totalVolumeUSD: 0,
        totalProtocolFeesUSD: 0,
        totalLVProtocolFeeUSD: 0,
        totalRouterFeeUSD: 0,
        ethVolumeUSD: 0,
        usdcVolumeUSD: 0,
        ethFeesUSD: 0,
        usdcFeesUSD: 0,
        days: 0,
      }
    }
    const qs = quarters[q]
    qs.days++

    for (const td of day.tokenDayData) {
      const vol = Number(td.volumeUSD) / 2 // divide by 2 to avoid double counting (SDK convention)
      const fee = Number(td.protocolFeesUSD)
      const lvFee = Number(td.liquidityVaultProtocolFeeUSD)
      const routerFee = Number(td.routerGatewayProtocolFeeUSD)
      const tokenAddr = td.token.id.toLowerCase()

      qs.totalVolumeUSD += vol
      qs.totalProtocolFeesUSD += fee
      qs.totalLVProtocolFeeUSD += lvFee
      qs.totalRouterFeeUSD += routerFee

      if (tokenAddr === ETH_ADDR) {
        qs.ethVolumeUSD += vol
        qs.ethFeesUSD += fee
      } else if (tokenAddr === USDC_ADDR) {
        qs.usdcVolumeUSD += vol
        qs.usdcFeesUSD += fee
      }
    }
  }

  // ── Print quarterly summary ───────────────────────────────────────────────

  const pad = (s: string, n: number) => s.padEnd(n)
  const sep = '─'.repeat(140)

  console.log(`\n${sep}`)
  console.log('QUARTERLY PROTOCOL FEE SUMMARY (All tokens, Base chain)')
  console.log(sep)
  console.log(
    `${pad('Quarter', 12)}${pad('Days', 6)}${pad('Total Volume', 18)}${pad('Protocol Fees', 18)}${pad('LV Fees', 18)}${pad('Router Fees', 18)}${pad('Avg Daily Vol', 18)}Avg Daily Fee`,
  )

  console.log(sep)
  const sortedQuarters = Object.keys(quarters).sort()

  let grandTotalFees = 0
  let grandTotalVolume = 0
  let grandTotalDays = 0

  for (const q of sortedQuarters) {
    const s = quarters[q]
    grandTotalFees += s.totalProtocolFeesUSD
    grandTotalVolume += s.totalVolumeUSD
    grandTotalDays += s.days

    const avgDailyVol = s.totalVolumeUSD / s.days
    const avgDailyFee = s.totalProtocolFeesUSD / s.days

    console.log(
      `${pad(q, 12)}${pad(String(s.days), 6)}${pad('$' + s.totalVolumeUSD.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${pad('$' + s.totalProtocolFeesUSD.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + s.totalLVProtocolFeeUSD.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + s.totalRouterFeeUSD.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + avgDailyVol.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${'$' + avgDailyFee.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
    )
  }

  console.log(sep)
  const avgDailyFeeTotal = grandTotalFees / grandTotalDays
  const avgDailyVolTotal = grandTotalVolume / grandTotalDays
  console.log(
    `${pad('TOTAL', 12)}${pad(String(grandTotalDays), 6)}${pad('$' + grandTotalVolume.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${pad('$' + grandTotalFees.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('', 18)}${pad('', 18)}${pad('$' + avgDailyVolTotal.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${'$' + avgDailyFeeTotal.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
  )

  // ── ETH-USDC specific breakdown ───────────────────────────────────────────

  console.log(`\n${sep}`)
  console.log('QUARTERLY ETH & USDC FEE BREAKDOWN')
  console.log(sep)
  console.log(
    `${pad('Quarter', 12)}${pad('ETH Vol', 18)}${pad('ETH Fees', 18)}${pad('USDC Vol', 18)}${pad('USDC Fees', 18)}${pad('ETH+USDC Fees', 18)}${'Implied bps'}`,
  )
  console.log(sep)

  for (const q of sortedQuarters) {
    const s = quarters[q]
    const combinedVol = s.ethVolumeUSD + s.usdcVolumeUSD
    const combinedFees = s.ethFeesUSD + s.usdcFeesUSD
    const impliedBps = combinedVol > 0 ? (combinedFees / combinedVol) * 10000 : 0

    console.log(
      `${pad(q, 12)}${pad('$' + s.ethVolumeUSD.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${pad('$' + s.ethFeesUSD.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + s.usdcVolumeUSD.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${pad('$' + s.usdcFeesUSD.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + combinedFees.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${impliedBps.toFixed(2)} bps`,
    )
  }

  // ── Last 90 days detail ───────────────────────────────────────────────────

  const now = Math.floor(Date.now() / 1000)
  const ninetyDaysAgo = now - 90 * 86400

  const last90 = data.filter((d) => d.date >= ninetyDaysAgo)
  console.log(`\n${sep}`)
  console.log(`LAST 90 DAYS DETAIL (${last90.length} days, from ${formatDate(last90[0]?.date ?? 0)})`)
  console.log(sep)

  let l90TotalFees = 0
  let l90TotalVol = 0
  let l90EthFees = 0
  let l90UsdcFees = 0
  let l90EthVol = 0
  let l90UsdcVol = 0
  let l90LvFees = 0
  let l90RouterFees = 0

  for (const day of last90) {
    for (const td of day.tokenDayData) {
      const vol = Number(td.volumeUSD) / 2
      const fee = Number(td.protocolFeesUSD)
      const tokenAddr = td.token.id.toLowerCase()

      l90TotalFees += fee
      l90TotalVol += vol
      l90LvFees += Number(td.liquidityVaultProtocolFeeUSD)
      l90RouterFees += Number(td.routerGatewayProtocolFeeUSD)

      if (tokenAddr === ETH_ADDR) {
        l90EthFees += fee
        l90EthVol += vol
      } else if (tokenAddr === USDC_ADDR) {
        l90UsdcFees += fee
        l90UsdcVol += vol
      }
    }
  }

  const l90Days = last90.length || 1
  const l90ImpliedBps = l90TotalVol > 0 ? (l90TotalFees / l90TotalVol) * 10000 : 0

  console.log(`  Total volume:            $${l90TotalVol.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
  console.log(`  Total protocol fees:     $${l90TotalFees.toLocaleString('en-US', { maximumFractionDigits: 2 })}`)
  console.log(`    - LV protocol fees:    $${l90LvFees.toLocaleString('en-US', { maximumFractionDigits: 2 })}`)
  console.log(`    - Router gateway fees: $${l90RouterFees.toLocaleString('en-US', { maximumFractionDigits: 2 })}`)
  console.log(`  ETH fees:                $${l90EthFees.toLocaleString('en-US', { maximumFractionDigits: 2 })} (vol: $${l90EthVol.toLocaleString('en-US', { maximumFractionDigits: 0 })})`)
  console.log(`  USDC fees:               $${l90UsdcFees.toLocaleString('en-US', { maximumFractionDigits: 2 })} (vol: $${l90UsdcVol.toLocaleString('en-US', { maximumFractionDigits: 0 })})`)
  console.log(`  Avg daily volume:        $${(l90TotalVol / l90Days).toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
  console.log(`  Avg daily fees:          $${(l90TotalFees / l90Days).toLocaleString('en-US', { maximumFractionDigits: 2 })}`)
  console.log(`  Implied fee rate:        ${l90ImpliedBps.toFixed(2)} bps`)
  console.log(`  Annualised fee revenue:  $${((l90TotalFees / l90Days) * 365).toLocaleString('en-US', { maximumFractionDigits: 0 })}`)

  // ── Top 10 recent daily snapshots ─────────────────────────────────────────

  console.log(`\n${sep}`)
  console.log('LAST 10 DAILY SNAPSHOTS')
  console.log(sep)
  console.log(
    `${pad('Date', 14)}${pad('Volume (USD)', 18)}${pad('Protocol Fees', 18)}${pad('LV Fees', 18)}${pad('Router Fees', 18)}${'Active Users'}`,
  )
  console.log(sep)

  const recentDays = data.slice(-10)
  for (const day of recentDays) {
    const vol = day.tokenDayData.reduce((acc, td) => acc + Number(td.volumeUSD) / 2, 0)
    const fees = day.tokenDayData.reduce((acc, td) => acc + Number(td.protocolFeesUSD), 0)
    const lvFees = day.tokenDayData.reduce((acc, td) => acc + Number(td.liquidityVaultProtocolFeeUSD), 0)
    const routerFees = day.tokenDayData.reduce((acc, td) => acc + Number(td.routerGatewayProtocolFeeUSD), 0)

    console.log(
      `${pad(formatDate(day.date), 14)}${pad('$' + vol.toLocaleString('en-US', { maximumFractionDigits: 0 }), 18)}${pad('$' + fees.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + lvFees.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${pad('$' + routerFees.toLocaleString('en-US', { maximumFractionDigits: 2 }), 18)}${day.walletCount}`,
    )
  }

  console.log(`\n${sep}`)
  console.log('NOTES')
  console.log(sep)
  console.log(`  - protocolFeesUSD = total protocol fees collected (taker fees routed to treasury)`)
  console.log(`  - liquidityVaultProtocolFeeUSD = fees from the liquidity vault (maker-taker orders)`)
  console.log(`  - routerGatewayProtocolFeeUSD = fees from router/gateway swap aggregation`)
  console.log(`  - Volume is halved to avoid double-counting (each trade touches 2 tokens)`)
  console.log(`  - Fee rate on Base: taker = 1 bps (100 ppm), maker = 0 bps`)
  console.log(`  - All taker fees route to treasury: ${TREASURY}`)

  console.log('\nDone.')
}

const TREASURY = '0xfb976Bae0b3Ef71843F1c6c63da7Df2e44B3836d'

main().catch((e) => {
  console.error('Fatal error:', e)
  process.exit(1)
})
