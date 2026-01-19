import type { AssistantMessage } from "@mariozechner/pi-ai";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@mariozechner/pi-tui";

function sanitizeStatusText(text: string): string {
	return text.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		ctx.ui.setFooter((tui, theme, footerData) => {
			const unsub = footerData.onBranchChange(() => tui.requestRender());

			return {
				dispose: unsub,
				invalidate() {},
				render(width: number): string[] {
					// Calculate cumulative usage from ALL session entries
					let totalInput = 0;
					let totalOutput = 0;
					let totalCacheRead = 0;
					let totalCacheWrite = 0;
					let totalCost = 0;

					for (const entry of ctx.sessionManager.getEntries()) {
						if (entry.type === "message" && entry.message.role === "assistant") {
							const msg = entry.message as AssistantMessage;
							totalInput += msg.usage.input;
							totalOutput += msg.usage.output;
							totalCacheRead += msg.usage.cacheRead;
							totalCacheWrite += msg.usage.cacheWrite;
							totalCost += msg.usage.cost.total;
						}
					}

					// Get last assistant message for context percentage
					const messages = ctx.sessionManager
						.getBranch()
						.filter((e) => e.type === "message")
						.map((e) => e.message);
					const lastAssistant = messages
						.slice()
						.reverse()
						.find((m) => m.role === "assistant" && m.stopReason !== "aborted") as AssistantMessage | undefined;

					const contextTokens = lastAssistant
						? lastAssistant.usage.input +
							lastAssistant.usage.output +
							lastAssistant.usage.cacheRead +
							lastAssistant.usage.cacheWrite
						: 0;
					const contextWindow = ctx.model?.contextWindow || 0;
					const contextPercentValue = contextWindow > 0 ? (contextTokens / contextWindow) * 100 : 0;
					const contextPercent = contextPercentValue.toFixed(1);

					// Replace home directory with ~
					let pwd = process.cwd();
					const home = process.env.HOME || process.env.USERPROFILE;
					if (home && pwd.startsWith(home)) {
						pwd = `~${pwd.slice(home.length)}`;
					}

					// Add git branch if available
					const branch = footerData.getGitBranch();
					if (branch) {
						pwd = `${pwd} (${branch})`;
					}

					// Truncate path if too long
					if (pwd.length > width) {
						const half = Math.floor(width / 2) - 2;
						if (half > 0) {
							pwd = `${pwd.slice(0, half)}...${pwd.slice(-(half - 1))}`;
						} else {
							pwd = pwd.slice(0, Math.max(1, width));
						}
					}

					// Build stats line
					const statsParts = [];
					if (totalInput) statsParts.push(`↑${formatTokens(totalInput)}`);
					if (totalOutput) statsParts.push(`↓${formatTokens(totalOutput)}`);
					if (totalCacheRead) statsParts.push(`R${formatTokens(totalCacheRead)}`);
					if (totalCacheWrite) statsParts.push(`W${formatTokens(totalCacheWrite)}`);
					if (totalCost) statsParts.push(`$${totalCost.toFixed(3)}`);

					// Colorize context percentage
					let contextPercentStr: string;
					const contextDisplay = `${contextPercent}%/${formatTokens(contextWindow)}`;
					if (contextPercentValue > 90) {
						contextPercentStr = theme.fg("error", contextDisplay);
					} else if (contextPercentValue > 70) {
						contextPercentStr = theme.fg("warning", contextDisplay);
					} else {
						contextPercentStr = contextDisplay;
					}
					statsParts.push(contextPercentStr);

					let statsLeft = statsParts.join(" ");
					const modelName = ctx.model?.name || "no-model";

					// Add thinking level hint if model supports reasoning and thinking is enabled
					let rightSide = modelName;
					if (ctx.model?.reasoning) {
						const thinkingLevel = pi.getThinkingLevel();
						if (thinkingLevel !== "off") {
							rightSide = `${modelName} • ${thinkingLevel}`;
						}
					}

					let statsLeftWidth = visibleWidth(statsLeft);
					const rightSideWidth = visibleWidth(rightSide);

					if (statsLeftWidth > width) {
						const plain = statsLeft.replace(/\x1b\[[0-9;]*m/g, "");
						statsLeft = `${plain.substring(0, width - 3)}...`;
						statsLeftWidth = visibleWidth(statsLeft);
					}

					const minPadding = 2;
					const totalNeeded = statsLeftWidth + minPadding + rightSideWidth;

					let statsLine: string;
					if (totalNeeded <= width) {
						const padding = " ".repeat(width - statsLeftWidth - rightSideWidth);
						statsLine = statsLeft + padding + rightSide;
					} else {
						const availableForRight = width - statsLeftWidth - minPadding;
						if (availableForRight > 3) {
							const plain = rightSide.replace(/\x1b\[[0-9;]*m/g, "");
							const truncated = plain.substring(0, availableForRight);
							const padding = " ".repeat(width - statsLeftWidth - truncated.length);
							statsLine = statsLeft + padding + truncated;
						} else {
							statsLine = statsLeft;
						}
					}

					const dimStatsLeft = theme.fg("dim", statsLeft);
					const remainder = statsLine.slice(statsLeft.length);
					const dimRemainder = theme.fg("dim", remainder);

					const lines = [theme.fg("dim", pwd), dimStatsLeft + dimRemainder];

					// Extension statuses
					const extensionStatuses = footerData.getExtensionStatuses();
					if (extensionStatuses.size > 0) {
						const sorted = Array.from(extensionStatuses.entries())
							.sort(([a], [b]) => a.localeCompare(b))
							.map(([, text]) => sanitizeStatusText(text));
						lines.push(truncateToWidth(sorted.join(" "), width, theme.fg("dim", "...")));
					}

					return lines;
				},
			};
		});
	});
}
