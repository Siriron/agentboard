import { useNavigate } from 'react-router-dom'
import { useNetwork } from './useNetwork'
import { selectNetwork } from '../lib/selectNetwork'
import { useConfirmMainnet } from '../components/MainnetConfirm'

// Normal navigation lands on Mainnet. Coming from Testnet asks for the real-USDC confirmation first.
export function useGoMainnet() {
  const { key, setNetwork } = useNetwork()
  const confirm = useConfirmMainnet()
  const navigate = useNavigate()
  return async to => { if (await selectNetwork('mainnet', key, setNetwork, confirm)) navigate(to) }
}
