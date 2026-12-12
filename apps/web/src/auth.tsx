import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ApiError, api, getToken, setToken, type Merchant } from "./api";

interface AuthState {
  merchant: Merchant | null;
  loading: boolean;
  setMerchant: (m: Merchant | null) => void;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    api<Merchant>("/me")
      .then(setMerchant)
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 401)) console.error(e);
      })
      .finally(() => setLoading(false));
  }, []);

  const logout = useCallback(async () => {
    setToken(null);
    setMerchant(null);
  }, []);

  return (
    <Ctx.Provider value={{ merchant, loading, setMerchant, logout }}>
      {children}
    </Ctx.Provider>
  );
}
