import { AuthGate } from '@/features/auth/AuthGate'
import { SignedInHome } from './SignedInHome'

export default function App() {
  return <AuthGate>{(profile) => <SignedInHome profile={profile} />}</AuthGate>
}
