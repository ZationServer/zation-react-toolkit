/*
Author: Ing. Luca Gian Scaringella
GitHub: LucaCode
Copyright(c) Ing. Luca Gian Scaringella
 */

import {Client, Databox, DataboxOptions} from "zation-client";
import {deepEqual} from "queric";

/**
 * How long a Databox stays connected after the last component let go of it.
 * A route change or the strict mode of React mounts it again right away,
 * then it keeps its connection and data.
 */
export const DATABOX_RELEASE_DELAY = 3000;

/**
 * The waits before a held Databox that is not connected is connected again, the last one repeats.
 * zation connects an active Databox again only when the socket connects or the token changes,
 * so a connect that got no answer in time (a loaded server) while the socket stayed would stay without data.
 */
export const DATABOX_RETRY_DELAYS = [1000,2000,4000,8000,15000];

/**
 * The current error listener of a component (a ref, so it may change with each render).
 */
export interface ErrorListenerRef {
    readonly current: ((error: Error) => void) | undefined;
}

export interface SharedDatabox {
    readonly client: Client;
    readonly identifier: string;
    readonly member: any;
    readonly options: DataboxOptions;
    readonly databox: Databox<any,any,any,any>;
    users: number;
    /**
     * Whether a component connected it and the release has not disconnected it yet.
     * Whether it is connected, the Databox tells (isConnected).
     */
    active: boolean;
    releaseTimeout?: ReturnType<typeof setTimeout>;
    retryTimeout?: ReturnType<typeof setTimeout>;
    /**
     * The connects sent again since the last one that stood.
     */
    retries: number;
    /**
     * The error listeners of the components that hold the Databox.
     */
    readonly errorListeners: ErrorListenerRef[];
}

const sharedDataboxes = new WeakMap<Client,SharedDatabox[]>();

function listOf(client: Client): SharedDatabox[] {
    let list = sharedDataboxes.get(client);
    if(list === undefined) sharedDataboxes.set(client,list = []);
    return list;
}

function scheduleRelease(shared: SharedDatabox) {
    shared.releaseTimeout = setTimeout(() => {
        shared.releaseTimeout = undefined;
        if(shared.users > 0) return;
        const list = listOf(shared.client), index = list.indexOf(shared);
        if(index !== -1) list.splice(index,1);
        if(shared.active) {
            shared.active = false;
            clearTimeout(shared.retryTimeout);
            shared.retryTimeout = undefined;
            shared.retries = 0;
            shared.databox.disconnect().catch(() => {});
        }
    },DATABOX_RELEASE_DELAY);
}

/**
 * Returns the Databox that all components with the same client, identifier,
 * member and options share. A new one goes again after the release delay
 * unless a component acquires it (a render that React discards).
 */
export function getSharedDatabox(client: Client, identifier: string, member: any, options: DataboxOptions,
    create: () => Databox<any,any,any,any>): SharedDatabox
{
    const list = listOf(client);
    for(let i = 0; i < list.length; i++) {
        const shared = list[i];
        if(shared.identifier === identifier && deepEqual(shared.member,member) &&
            deepEqual(shared.options,options)) return shared;
    }
    const shared: SharedDatabox = {client,identifier,member,options,databox: create(),users: 0,active: false,
        retries: 0,errorListeners: []};
    //lost with the socket: zation connects it when the socket is back, unless that connect gets no answer
    shared.databox.onDisconnect(self => {if(!self && shared.active) retryLater(shared);});
    list.push(shared);
    scheduleRelease(shared);
    return shared;
}

/**
 * Tells a failed connect to the error listeners of the components that hold the Databox,
 * without one to console.error. The Databox stays active and connects when the connection comes back.
 * A listener that throws goes to console.error, the others still get the error.
 */
function reportConnectError(shared: SharedDatabox, error: Error) {
    let reported = false;
    for(const listener of shared.errorListeners.slice()) {
        if(listener.current === undefined) continue;
        reported = true;
        try {listener.current(error);}
        catch (listenerError) {console.error(`The error listener of the Databox ${shared.identifier} threw.`,listenerError);}
    }
    if(!reported) console.error(`The Databox ${shared.identifier} did not connect.`,error);
}

/**
 * Whether the server did not answer the connect in time.
 * zation-client wraps the error of the first connect in a RawError.
 */
function isUnanswered(error: any): boolean {
    const cause = typeof error?.getRawError === 'function' ? error.getRawError() : error;
    return cause?.name === 'TimeoutError';
}

/**
 * Connects the Databox, again later when the server did not answer in time.
 * A failed connect is told, one that got no answer only when tellUnanswered.
 */
function connect(shared: SharedDatabox, tellUnanswered: boolean) {
    shared.databox.connect(shared.member).then(() => {shared.retries = 0;},error => {
        const unanswered = isUnanswered(error);
        if(!unanswered || tellUnanswered) reportConnectError(shared,error);
        if(unanswered) retryLater(shared);
    });
}

/**
 * Connects the Databox again after the next retry delay while it is held and not connected.
 * Without the socket it only waits, zation connects it when the socket is back.
 */
function retryLater(shared: SharedDatabox) {
    if(shared.retryTimeout !== undefined) return;
    const delay = DATABOX_RETRY_DELAYS[Math.min(shared.retries,DATABOX_RETRY_DELAYS.length - 1)];
    shared.retryTimeout = setTimeout(() => {
        shared.retryTimeout = undefined;
        if(!shared.active || shared.databox.isConnected()) {
            shared.retries = 0;
            return;
        }
        shared.retries++;
        if(!shared.client.connected) retryLater(shared);
        else connect(shared,false);
    },delay);
}

/**
 * Connects the Databox for a component and returns the release.
 * The last release disconnects it after the release delay.
 * A failed connect goes to the error listener of each component that holds it,
 * one that got no answer is sent again until one stands.
 */
export function acquireSharedDatabox(shared: SharedDatabox, errorListener?: ErrorListenerRef): () => void {
    if(shared.releaseTimeout !== undefined) {
        clearTimeout(shared.releaseTimeout);
        shared.releaseTimeout = undefined;
    }
    //a release that came first took it out
    const list = listOf(shared.client);
    if(list.indexOf(shared) === -1) list.push(shared);
    shared.users++;
    if(errorListener) shared.errorListeners.push(errorListener);
    if(!shared.active) {
        shared.active = true;
        connect(shared,true);
    }
    let released = false;
    return () => {
        if(released) return;
        released = true;
        if(errorListener) shared.errorListeners.splice(shared.errorListeners.indexOf(errorListener),1);
        if(--shared.users === 0) scheduleRelease(shared);
    };
}
