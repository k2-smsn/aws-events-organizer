import { SendMessageBatchCommand, SQSClient } from "@aws-sdk/client-sqs";

// The refund queue carries ONE thing: refund this payment, by paymentId. The payment item itself holds everything else, so a
// message can be sent twice or arrive late without harm, because the worker reads the payment's current state first.
const sqs = new SQSClient({});

export const refundMessage = (paymentId: string): string => JSON.stringify({ paymentId });

export const parseRefundMessage = (body: string | undefined): string | null => {
  try {
    const paymentId = (JSON.parse(body ?? "") as { paymentId?: unknown }).paymentId;
    return typeof paymentId === "string" && paymentId !== "" ? paymentId : null;
  } catch {
    return null;
  }
};

// Queues the payments (up to 10 per call, SQS's batch limit). Returns the ids SQS did NOT accept.
export const enqueueRefunds = async (queueUrl: string, paymentIds: string[]): Promise<string[]> => {
  const rejected: string[] = [];
  for (let i = 0; i < paymentIds.length; i += 10) {
    const chunk = paymentIds.slice(i, i + 10);
    const res = await sqs.send(
      new SendMessageBatchCommand({ QueueUrl: queueUrl, Entries: chunk.map((id, n) => ({ Id: String(n), MessageBody: refundMessage(id) })) })
    );
    for (const failed of res.Failed ?? []) rejected.push(chunk[Number(failed.Id)] as string);
  }
  return rejected;
};
