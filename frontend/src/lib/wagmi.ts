import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { arbitrumSepolia, hardhat } from "wagmi/chains";

export const config = getDefaultConfig({
  appName: "ChainFlow",
  projectId: process.env.NEXT_PUBLIC_WALLET_CONNECT_ID || "chainflow-dev",
  chains: [
    arbitrumSepolia,
    ...(process.env.NODE_ENV === "development" ? [hardhat] : []),
  ],
  ssr: true,
});
