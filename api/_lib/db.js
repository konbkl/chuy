import { MongoClient } from 'mongodb';

// Reuse one client across warm serverless invocations.
let clientPromise = globalThis.__averonMongo;

export async function getDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not configured');
  if (!clientPromise) {
    clientPromise = new MongoClient(uri, { maxPoolSize: 5 }).connect();
    globalThis.__averonMongo = clientPromise;
  }
  const client = await clientPromise;
  return client.db(process.env.MONGODB_DB || 'averon_bot');
}
