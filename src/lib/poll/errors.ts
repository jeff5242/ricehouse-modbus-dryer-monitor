/** runPoll 連不上 NPort 時寫進 errors 的訊息開頭；排程用它判斷要不要提早重試。 */
export const TCP_CONNECT_ERROR_PREFIX = "TCP 連線失敗";
