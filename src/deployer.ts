import { ethers } from "ethers";
import {
  createProvider,
  DeploymentInfo,
  getNetworkInfo,
  getRoleWallets,
  loadArtifact,
  saveDeployment,
} from "./chain.js";

async function deployContract(
  signer: ethers.Signer,
  contractPath: string,
  contractName: string,
  args: unknown[] = []
) {
  const artifact = loadArtifact(contractPath, contractName);
  const factory = new ethers.ContractFactory(
    artifact.abi,
    artifact.bytecode,
    signer
  );
  const contract = await factory.deploy(...args);
  await contract.waitForDeployment();
  const address = await contract.getAddress();
  return { contract, address };
}

/**
 * Deploys DepositForwarder, DepositFactory, PayoutFactory, and MockERC20
 * to either `localhost` or `sepolia`, saving the result to `deployments/<net>.json`.
 */
export async function deployAllContracts(
  networkArg?: string,
  onProgress?: (step: string) => void
): Promise<DeploymentInfo> {
  const net = getNetworkInfo(networkArg);
  const provider = createProvider(net.rpcUrl);
  const wallets = getRoleWallets(net.name, provider);
  const deployer = wallets.relayer;
  const mainVault = wallets.mainVaultAddress;
  const hotPayoutAddress = wallets.hotPayout.address;

  const balance = await provider.getBalance(deployer.address);
  if (balance === 0n) {
    throw new Error(
      `Deployer ${deployer.address} has 0 ETH. Claim free Sepolia ETH from a faucet first.`
    );
  }

  onProgress?.("1/4 Deploying DepositForwarder...");
  const { address: depositForwarder } = await deployContract(
    deployer,
    "DepositForwarder.sol",
    "DepositForwarder",
    [mainVault]
  );

  onProgress?.("2/4 Deploying DepositFactory...");
  const { address: depositFactory } = await deployContract(
    deployer,
    "DepositFactory.sol",
    "DepositFactory",
    [depositForwarder]
  );

  onProgress?.("3/4 Deploying PayoutFactory...");
  const { contract: payoutFactoryContract, address: payoutFactory } =
    await deployContract(deployer, "PayoutFactory.sol", "PayoutFactory", [
      deployer.address,
    ]);

  if (hotPayoutAddress.toLowerCase() !== deployer.address.toLowerCase()) {
    onProgress?.(`Authorizing Hot Payout relayer ${hotPayoutAddress}...`);
    const tx = await (payoutFactoryContract as ethers.Contract).setRelayer(
      hotPayoutAddress,
      true
    );
    await tx.wait();
  }

  onProgress?.("4/6 Deploying MockERC20 (tUSDC)...");
  const { address: mockUsdc } = await deployContract(
    deployer,
    "MockERC20.sol",
    "MockERC20",
    ["Test USD Coin", "tUSDC", 6]
  );

  onProgress?.("5/6 Deploying StealthDepositForwarder...");
  const { address: stealthDepositForwarder } = await deployContract(
    deployer,
    "StealthDepositForwarder.sol",
    "StealthDepositForwarder"
  );

  onProgress?.("6/6 Deploying StealthDepositFactory...");
  const { address: stealthDepositFactory } = await deployContract(
    deployer,
    "StealthDepositFactory.sol",
    "StealthDepositFactory",
    [stealthDepositForwarder]
  );

  const info: DeploymentInfo = {
    network: net.name,
    chainId: net.chainId,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    mainVault,
    depositForwarder,
    depositFactory,
    stealthDepositForwarder,
    stealthDepositFactory,
    payoutFactory,
    mockUsdc,
  };
  saveDeployment(info);
  return info;
}
