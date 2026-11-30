import {
  AggregateField,
  AggregateQuerySnapshot,
  AggregateSpec,
  CollectionReference,
  DocumentReference,
  DocumentSnapshot,
  FieldPath,
  Firestore,
  OrderByDirection,
  Query,
  QuerySnapshot,
  SetOptions,
  SnapshotListenOptions,
  WhereFilterOp,
  WriteBatch,
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  endAt,
  endBefore,
  getAggregateFromServer,
  getCountFromServer,
  getDoc,
  getDocs,
  getPersistentCacheIndexManager,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  startAfter,
  startAt,
  terminate,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";

export class WrappedFirestore {
  public readonly persistenceEnabled: boolean;

  constructor(private readonly firestore: Firestore) {
    this.persistenceEnabled = !!getPersistentCacheIndexManager(firestore);
  }

  public collection<T = any>(path: string): WrappedCollectionReference<T> {
    return new WrappedCollectionReference(collection(this.firestore, path) as any);
  }

  public batch(): WrappedWriteBatch {
    return new WrappedWriteBatch(writeBatch(this.firestore));
  }

  /**
   * Tears down the SDK's backend connection. Pending writes are retained and
   * flushed once the network is re-enabled. See useFirestoreConnectionHealth
   * for why we ever want to do this deliberately.
   */
  public async disableNetwork(): Promise<void> {
    await disableNetwork(this.firestore);
  }

  /** Re-establishes the backend connection with brand new streams. */
  public async enableNetwork(): Promise<void> {
    await enableNetwork(this.firestore);
  }

  /**
   * Shuts this instance down for good and deletes its offline cache, along
   * with any writes not yet sent. Only a page reload brings Firestore back.
   */
  public async clearCache(): Promise<void> {
    await terminate(this.firestore);
    await clearIndexedDbPersistence(this.firestore);
  }
}

/**
 * Implements the same API as the original Firestore SDK (non-modular) because
 * it's much easier to mock a single object than a bunch of functions.
 *
 * Also adds a `descriptor` property to each query since Firestore's internal
 * query obfuscation makes it hard to tell what query is being executed.
 *
 * Wraps error handling for all methods that may throw security rules errors,
 * because otherwise Firestore gives you no information about what went wrong.
 */
export class WrappedQuery<T = any> {
  constructor(
    protected readonly query: Query<T>,
    public descriptor: string,
  ) {}

  public get internalRef(): Query<T> {
    return this.query;
  }

  public where(fieldPath: string | FieldPath, opStr: WhereFilterOp, value: any): WrappedQuery<T> {
    const newQuery = query(this.query, where(fieldPath, opStr, value));
    return new WrappedQuery(
      newQuery,
      `${this.descriptor}.where("${fieldPath}", "${opStr}", ${JSON.stringify(value)})`,
    );
  }

  public orderBy(fieldPath: string, directionStr?: OrderByDirection): WrappedQuery<T> {
    const newQuery = query(this.query, orderBy(fieldPath, directionStr));
    return new WrappedQuery(
      newQuery,
      `${this.descriptor}.orderBy("${fieldPath}", "${directionStr}")`,
    );
  }

  public startAt(...fieldValues: unknown[]): WrappedQuery<T>;
  public startAt(snapshot: DocumentSnapshot<T>): WrappedQuery<T>;

  startAt(...args: any): WrappedQuery<T> {
    const newQuery = query(this.query, startAt(...args));
    const newDescriptor = `${this.descriptor}.startAt(${serializeArgs(args)})`;
    return new WrappedQuery(newQuery, newDescriptor);
  }

  public startAfter(snapshot: DocumentSnapshot<T>): WrappedQuery<T> {
    const newQuery = query(this.query, startAfter(snapshot));
    const newDescriptor = `${this.descriptor}.startAfter(${serializeSnapshot(snapshot)})`;
    return new WrappedQuery(newQuery, newDescriptor);
  }

  public endAt(...fieldValues: unknown[]): WrappedQuery<T>;
  public endAt(snapshot: DocumentSnapshot<T>): WrappedQuery<T>;

  endAt(...args: any): WrappedQuery<T> {
    const newQuery = query(this.query, endAt(...args));
    const newDescriptor = `${this.descriptor}.endAt(${serializeArgs(args)})`;
    return new WrappedQuery(newQuery, newDescriptor);
  }

  public endBefore(snapshot: DocumentSnapshot<T>): WrappedQuery<T> {
    const newQuery = query(this.query, endBefore(snapshot));
    const newDescriptor = `${this.descriptor}.endBefore(${serializeSnapshot(snapshot)})`;
    return new WrappedQuery(newQuery, newDescriptor);
  }

  public limit(num: number): WrappedQuery<T> {
    const newQuery = query(this.query, limit(num));
    return new WrappedQuery(newQuery, `${this.descriptor}.limit(${num})`);
  }

  public limitToLast(num: number): WrappedQuery<T> {
    const newQuery = query(this.query, limitToLast(num));
    return new WrappedQuery(newQuery, `${this.descriptor}.limitToLast(${num})`);
  }

  public count(): WrappedCountQuery {
    // This API design matches the firebase-admin SDK.
    return new WrappedCountQuery(query(this.query));
  }

  public aggregate<AggregateSpecType extends AggregateSpec>(
    spec: AggregateSpecType,
  ): WrappedAggregateQuery<AggregateSpecType> {
    // This API design matches the firebase-admin SDK.
    return new WrappedAggregateQuery(query(this.query), spec);
  }

  public async get(): Promise<QuerySnapshot<T>> {
    try {
      return await getDocs(this.query);
    } catch (error: any) {
      console.error(`Error getting docs for ${this.descriptor}:`, error?.message);
      throw error;
    }
  }

  public onSnapshot(
    options: SnapshotListenOptions,
    onNext: (snapshot: QuerySnapshot<T>) => void,
    onError?: (error: Error) => void,
  ): () => void {
    const onErrorWrapper = (error: Error) => {
      console.error(`Error on snapshot for ${this.descriptor}:`, error?.message);
      onError?.(error);
    };

    return onSnapshot(this.query, options, onNext, onErrorWrapper);
  }
}

export class WrappedCountQuery {
  constructor(protected readonly query: Query<any>) {}

  public async get(): Promise<AggregateQuerySnapshot<{ count: AggregateField<number> }>> {
    return getCountFromServer(this.query);
  }
}

export class WrappedAggregateQuery<AggregateSpecType extends AggregateSpec> {
  constructor(
    protected readonly query: Query<any>,
    protected readonly spec: AggregateSpecType,
  ) {}

  public async get(): Promise<AggregateQuerySnapshot<AggregateSpecType>> {
    return getAggregateFromServer(this.query, this.spec);
  }
}

export class WrappedCollectionReference<T = any> extends WrappedQuery<T> {
  constructor(protected readonly collection: CollectionReference<T>) {
    super(collection, collection.path);
  }

  public doc(id?: string): WrappedDocumentReference<T> {
    return new WrappedDocumentReference(
      // Keeping this quirk of the old Firebase SDK that didn't carry over
      // to the modular one. Apparently doc() checks for an argument OF
      // undefined and doesn't treat it like the absence of an argument.
      id ? doc(this.collection, id) : doc(this.collection),
    );
  }

  public get path(): string {
    return this.collection.path;
  }
}

/**
 * Wraps error handling for all methods that may throw security rules errors,
 * because otherwise Firestore gives you no information about what went wrong.
 */
export class WrappedDocumentReference<T = any> {
  constructor(private readonly ref: DocumentReference<T>) {}

  public get internalRef(): DocumentReference<T> {
    return this.ref;
  }

  public get path(): string {
    return this.ref.path;
  }

  public get id(): string {
    return this.ref.id;
  }

  public async get(): Promise<DocumentSnapshot<T>> {
    try {
      return await getDoc(this.ref);
    } catch (error: any) {
      console.error(`Error getting doc for ${this.ref.path}:`, error?.message);
      throw error;
    }
  }

  public onSnapshot(
    onNext: (snapshot: DocumentSnapshot<T>) => void,
    onError?: (error: Error) => void,
  ): () => void;

  public onSnapshot(
    options: SnapshotListenOptions,
    onNext: (snapshot: DocumentSnapshot<T>) => void,
    onError?: (error: Error) => void,
  ): () => void;

  public onSnapshot(
    optionsOrNext: SnapshotListenOptions | ((snapshot: DocumentSnapshot<T>) => void),
    onNextOrError?: ((snapshot: DocumentSnapshot<T>) => void) | ((error: Error) => void),
    onError?: (error: Error) => void,
  ): () => void {
    const onErrorWrapper = (error: Error) => {
      console.error(`Error on snapshot for ${this.ref.path}:`, error?.message);
      onError?.(error);
    };

    return onSnapshot(this.ref as any, optionsOrNext as any, onNextOrError as any, onErrorWrapper);
  }

  public async set(data: any, options: SetOptions = {}): Promise<void> {
    try {
      await setDoc(this.ref, data, options);
    } catch (error: any) {
      console.error(`Error setting doc for ${this.ref.path}:`, error?.message);
      throw error;
    }
  }

  public async update(data: any): Promise<void> {
    try {
      await updateDoc(this.ref, data);
    } catch (error: any) {
      console.error(`Error updating doc for ${this.ref.path}:`, error?.message);
      throw error;
    }
  }

  public async delete(): Promise<void> {
    try {
      await deleteDoc(this.ref);
    } catch (error: any) {
      console.error(`Error deleting doc for ${this.ref.path}:`, error?.message);
      throw error;
    }
  }
}

export class WrappedWriteBatch {
  constructor(private readonly batch: WriteBatch) {}

  public set<T>(ref: WrappedDocumentReference<T>, data: any, options: SetOptions = {}) {
    return this.batch.set(unwrap(ref), data as any, options);
  }

  public update<T>(ref: WrappedDocumentReference<T>, data: any) {
    return this.batch.update(unwrap(ref), data);
  }

  public delete(ref: WrappedDocumentReference | DocumentReference) {
    return this.batch.delete(unwrap(ref));
  }

  public commit(): Promise<void> {
    return this.batch.commit();
  }
}

function serializeArgs(args: any[]): string {
  return args.map((a) => JSON.stringify(a)).join(", ");
}

function serializeSnapshot(snapshot: DocumentSnapshot<any>): string {
  return `<document ${snapshot.ref.path}/${snapshot.id}>`;
}

function unwrap(ref: WrappedDocumentReference | DocumentReference) {
  return "internalRef" in ref ? ref.internalRef : ref;
}
