



// Store.prototype._getFreeCapacity = Store.prototype.getFreeCapacity
// Store.prototype.getFreeCapacity = function (resType) {
//     let freeCap = this._getFreeCapacity(resType)
//     return freeCap<0?0:freeCap
// }


Store.prototype.isEmpty = function () {
    return  (this.getAllResTypeCount()==0)
}

Store.prototype.isFull = function () {
    return  (this.getFreeCapacity(RESOURCE_ENERGY)<=0)
}

Store.prototype.getLabReactionEmpty = function () {
    return this.getLabReactionCnt()==0
}

Store.prototype.getLabReactionCnt = function () {
    let cnt = 0
    for(let k of Object.keys(this)){
        if(this[k]>0&&k!=RESOURCE_ENERGY){
            cnt += this[k]
        }
    }
    return cnt
}

Store.prototype.getLabReactionResType = function () {
    for(let k of Object.keys(this)){
        if(this[k]>0&&k!=RESOURCE_ENERGY){
            return k
        }
    }
    return undefined
}

Store.prototype.getResTypeList = function () {
    let t = []
    for(let k of Object.keys(this)){
        if(this[k]>0){
            t.push(k)
        }
    }
    return t
}

Store.prototype.getAllResTypeCount = function () {
    let sum = 0
    for(let k of Object.keys(this)){
        if(this[k]>0){
            sum += this[k]
        }
    }
    return sum
}

Store.prototype.getLessResTypes = function () {
    return this.getResTypeList().sort((a,b)=>this[a]-this[b])
}

Store.prototype.getLessResTypesExceptEnergy = function () {
    return this.getResTypeList().filter(e=>e!=RESOURCE_ENERGY)
        .sort((a,b)=>this[a]-this[b])
}

// 幂等闸：任何原因导致本模块被再次执行（并行会话的同名重载、未来热修拼装），
// 都不能把 `$send` 指回包装器自身 —— 否则 `send` → `$send` → `send` 无限递归
// （2026-12-03 线上 RangeError: Maximum call stack size exceeded，crossShardSupply
// 每 tick 崩一次，见 codeHealth.lastError）。
if (!StructureTerminal.prototype.$send) {
    StructureTerminal.prototype.$send = StructureTerminal.prototype.send
    StructureTerminal.prototype.send = function (...e) {
        if(this._send)return ERR_TIRED;
        // Terminal Nodes（2026-12-16）：断链时引擎返回 ERR_NO_PATH。先按同口径拦下，
        // 让所有调用方的 code==OK 判断照常生效（连通性整 tick 固定）。
        if(typeof Utils !== "undefined" && Utils.terminalLinked && typeof e[2] === "string"
            && !Utils.terminalLinked(this.pos.roomName, e[2])) return ERR_NO_PATH;
        let code = this.$send(...e)
        if(code==OK)this._send = true;
        return code;
    }
}

