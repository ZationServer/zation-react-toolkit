/*
Author: Ing. Luca Gian Scaringella
GitHub: LucaCode
Copyright(c) Ing. Luca Gian Scaringella
 */

import {Databox} from "zation-client";
import {useCallback, useRef} from "react";

export interface DataboxSnapshot {
    readonly databox: Databox<any,any,any,any>;
    readonly data: any;
}

//The snapshot counts while the databox still has the same data. The client replaces its data at every change (3.0.0-beta.3 on),
//so a change between the first render and the subscription, which no listener hears, is seen when react asks again after subscribing.
//The wrapper is for a change in place: once subscribed, the listener drops the snapshot and the next one is a new object.
export function useDataboxSnapshot(databox: Databox<any,any,any,any>) {
    const snapshotRef = useRef<DataboxSnapshot | null>(null);
    const subscribe = useCallback((onChange: () => void) => {
        const listener = () => {
            snapshotRef.current = null;
            onChange();
        };
        databox.onDataChange(listener);
        return () => databox.offDataChange(listener);
    },[databox]);
    const getSnapshot = useCallback((): DataboxSnapshot => {
        const snapshot = snapshotRef.current;
        if(snapshot !== null && snapshot.databox === databox && snapshot.data === databox.data) return snapshot;
        return snapshotRef.current = {databox, data: databox.data};
    },[databox]);
    return {subscribe, getSnapshot};
}
