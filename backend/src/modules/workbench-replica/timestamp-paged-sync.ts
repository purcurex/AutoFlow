import { sourceTime, timeText, sameTimestampScope, validateTimestampDocument, type TimestampScope, type TimestampDocument, type TimestampMode, type TimestampStore } from './timestamp-sync'

export type TimestampNumberedQuery = { from:string; to:string; pageNo:number; pageSize:number; byCreation?:true; deferredPurchaseIds?:ReadonlySet<string> }
export interface TimestampNumberedSource {
  selectsCreationAndModification?: boolean
  selectsById?: boolean
  ordering?: 'modified' | 'id'
  assertReady(scope:TimestampScope):void
  captureIdentityBasis?():Record<string,unknown>|null
  page(scope:TimestampScope, query:TimestampNumberedQuery):Promise<{scope:TimestampScope;rows:TimestampDocument[];totalCount:number;lastPage:boolean;skippedOversizedIds?:string[]}>
}
/** Ordinary pages are not a snapshot or keyset. A fixed local cutoff is only a capture watermark. */
export class TimestampPagedSync {
  constructor(private readonly store:TimestampStore,private readonly source:TimestampNumberedSource,
    private readonly now=()=>new Date().toISOString(),
    private readonly options={overlapSeconds:600,safetyLagSeconds:120,pageSize:100,maxPages:1000,fullCompensationSeconds:86400},
    private readonly segmentIncremental=false) {
    if(Object.values(options).some(n=>!Number.isSafeInteger(n)||n<1)||options.pageSize>200||options.maxPages>1000)throw Error('timestamp_invalid_options')
  }
  async run(scope:TimestampScope,mode:TimestampMode,byCreation=false,
    onPage?: (progress:{pageNo:number;pageRows:number;stagedRows:number;totalCount:number;fetchMs:number;stageMs:number;skippedOversizedIds?:string[]})=>void,
    onCaptureComplete?: (runId:string)=>Promise<void>){
    if(!['initialize','incremental','reconcile'].includes(mode))throw Error('timestamp_invalid_mode')
    if(byCreation&&(mode!=='initialize'&&mode!=='reconcile'||scope.entityCode!=='hzkj_orders'&&!this.source.selectsById))throw Error('timestamp_creation_requires_order_initialization')
    if(this.options.pageSize>100&&(!byCreation||scope.entityCode!=='hzkj_orders'))throw Error('timestamp_invalid_options')
    return this.store.exclusive(scope,async session=>{
      this.source.assertReady(scope)
      const previous=await session.checkpoint(),capturedAt=this.now(),now=sourceTime(capturedAt)
      if(mode==='initialize'&&previous)throw Error('timestamp_already_initialized')
      if(mode!=='initialize'&&!previous)throw Error('timestamp_initialization_required')
      if(this.segmentIncremental){
        const replayed=await session.replayComplete?.(mode,previous)
        if(replayed)return replayed
      }
      if(mode==='incremental'&&!this.segmentIncremental){
        const fullAt=await session.lastFullCapture?.()
        if(!fullAt||now-sourceTime(fullAt)>=BigInt(this.options.fullCompensationSeconds)*1000000000n)throw Error('timestamp_full_compensation_required')
      }
      // The package accepts seconds. Never advance W beyond the exact upper bound sent upstream.
      const second=1000000000n
      const cutoff=(now/second-BigInt(this.options.safetyLagSeconds))*second
      if(previous&&cutoff<=sourceTime(previous))throw Error('timestamp_clock_not_advanced')
      const segmented=this.segmentIncremental&&mode==='incremental'&&this.source.selectsById
      const deferredPurchaseIds=scope.entityCode==='hzkj_purorderbill'&&this.source.selectsById===true?new Set(await session.deferredPurchaseIds?.()??[]):undefined
      const segmentSize=7200n*second
      let checkpoint=mode==='incremental'?sourceTime(previous)/second*second:0n
      let end=segmented&&checkpoint+segmentSize<cutoff?checkpoint+segmentSize:cutoff
      const capture=async(lower:string,upper:string)=>{
        const runId=await session.start(mode,lower,upper)
        try{
          let expected:number|undefined,after:{time:string;id:string}|null=null
          const seen=new Set<string>()
          let skippedCount=0
          const request=(pageNo:number):TimestampNumberedQuery=>({
            from:lower,to:upper,pageNo,pageSize:this.options.pageSize,...(byCreation?{byCreation:true as const}:{}),...(deferredPurchaseIds?.size?{deferredPurchaseIds}:{})
          })
          const fetchPage=async(pageNo:number)=>{
            const started=performance.now()
            const page=await this.source.page(scope,request(pageNo))
            return {page,fetchMs:Math.round(performance.now()-started)}
          }
          let prefetched:Promise<PromiseSettledResult<Awaited<ReturnType<typeof fetchPage>>>>|undefined
          for(let pageNo=1;pageNo<=this.options.maxPages;pageNo++){
            const query=request(pageNo)
            const ready=await prefetched
            prefetched=undefined
            this.source.assertReady(scope)
            if(ready?.status==='rejected')throw ready.reason
            const {page,fetchMs}=ready?.status==='fulfilled'?ready.value:await fetchPage(pageNo)
            if(!sameTimestampScope(page?.scope,scope)||!Array.isArray(page.rows)||!Number.isSafeInteger(page.totalCount)||page.totalCount<0||typeof page.lastPage!=='boolean'||page.rows.length>query.pageSize)throw Error('timestamp_page_invalid')
            expected??=page.totalCount
            if(expected!==page.totalCount)throw Error('timestamp_total_changed')
            for(const row of page.rows){
              validateTimestampDocument(row,scope)
              const newlyCreated=!byCreation&&this.source.selectsCreationAndModification&&row.createdAt&&sourceTime(row.createdAt)>=sourceTime(lower)&&sourceTime(row.createdAt)<sourceTime(upper)
              const time=byCreation||newlyCreated?row.createdAt:row.modifiedAt
              if(!time)throw Error('timestamp_row_outside_window')
              const rowTime=sourceTime(time)
              if(byCreation?rowTime>sourceTime(upper):rowTime<sourceTime(lower)||(!this.source.selectsById&&rowTime>=sourceTime(upper)))throw Error('timestamp_row_outside_window')
              if(seen.has(row.id))throw Error('timestamp_duplicate_source')
              // Numbered pages expose seconds, not the precise source ordering key. Equal
              // timestamps may contain any ID order; global IDs/count still must reconcile.
              if(!byCreation&&after&&(this.source.ordering==='id'?BigInt(row.id)<=BigInt(after.id):rowTime<sourceTime(after.time)))throw Error('timestamp_cursor_not_monotonic')
              seen.add(row.id);after={time,id:row.id}
            }
            const skipped=page.skippedOversizedIds??[]
            if(!Array.isArray(skipped)||skipped.length&&(!deferredPurchaseIds||page.rows.length+skipped.length>query.pageSize))throw Error('timestamp_page_invalid')
            for(const id of skipped){
              if(typeof id!=='string'||!/^[1-9]\d{0,30}$/.test(id)||seen.has(id))throw Error('timestamp_invalid_skipped_purchase_id')
              seen.add(id);deferredPurchaseIds!.add(id)
            }
            skippedCount+=skipped.length
            if(seen.size>expected||page.lastPage!==(seen.size===expected)||!page.lastPage&&page.rows.length+skipped.length!==query.pageSize)throw Error('timestamp_page_incomplete')
            const metadata={protocol:'ordinary_modified_pages',...(byCreation?{selectionTime:'created'}:this.source.selectsCreationAndModification?{selectionTime:'created_or_modified'}:{}),clockBasis:'local_capture_time',capturedAt,identityBasis:this.source.captureIdentityBasis?.()??null,consistency:'eventual',sameTimestampIdOrderVerified:false,fullCompensationRequired:!this.segmentIncremental,fullCompensationSeconds:this.options.fullCompensationSeconds,sourceScopeProof:false,deletionDetection:'pending_explicit_existence_api',presentation:'previous_snapshot',publicationPending:true,...(deferredPurchaseIds?.size?{captureIncomplete:true,deferredPurchaseCount:deferredPurchaseIds.size}:{}),...(skippedCount?{skippedOversizedCount:skippedCount,sourceDirectoryCount:expected}:{})}
            const replay=this.segmentIncremental&&page.lastPage?{ checkpoint:mode==='incremental'?timeText(checkpoint):null,metadata }:undefined
            if(this.segmentIncremental&&!page.lastPage&&pageNo<this.options.maxPages){
              prefetched=fetchPage(pageNo+1).then(
                value=>({status:'fulfilled',value}),
                reason=>({status:'rejected',reason}),
              )
            }
            const stageStarted=performance.now()
            try{
              await session.stage(runId,page.rows,{mode:byCreation?'created':'modified',from:lower,to:upper,after:null,limit:query.pageSize,pageNo,pagination:'ordinary',...(skipped.length?{skippedOversizedIds:skipped}:{}),...(page.lastPage&&(byCreation||replay)?{verifiedTotal:seen.size-skippedCount}:{}),...(replay?{replay}:{})})
            }catch(error){
              await prefetched
              throw error
            }
            onPage?.({pageNo,pageRows:page.rows.length,stagedRows:seen.size-skippedCount,totalCount:expected,fetchMs,stageMs:Math.round(performance.now()-stageStarted),...(skipped.length?{skippedOversizedIds:skipped}:{})})
            if(page.lastPage){
              await onCaptureComplete?.(runId)
              this.source.assertReady(scope)
              const committed=await session.commit(runId,upper,[],false,metadata)
              return {...committed,pages:pageNo,rows:seen.size-skippedCount}
            }
          }
          throw Error('timestamp_page_limit')
        }catch(error){await session.fail(runId,error instanceof Error&&/^timestamp_[a-z_]+$/.test(error.message)?error.message:'timestamp_sync_failed');throw error}
      }
      let summary:Record<string,unknown>={}
      let pages=0,rows=0,changed=0,inserted=0,updated=0,unchanged=0,sameTimeChanged=0,skippedOversizedCount=0
      while(true){
        const overlap=BigInt(this.options.overlapSeconds)*second
        const lower=mode==='incremental'&&checkpoint>overlap?timeText(checkpoint-overlap):'1970-01-01T00:00:00Z'
        try{
          summary=await capture(lower,timeText(end))
        }catch(error){
          if(!segmented||!(error instanceof Error)||error.message!=='timestamp_directory_response_too_large'||end-checkpoint<=second)throw error
          end=checkpoint+(end-checkpoint)/(2n*second)*second
          continue
        }
        pages+=Number(summary.pages??0)
        rows+=Number(summary.rows??0)
        changed+=Number(summary.changed??0)
        inserted+=Number(summary.inserted??0)
        updated+=Number(summary.updated??0)
        unchanged+=Number(summary.unchanged??0)
        sameTimeChanged+=Number(summary.sameTimeChanged??0)
        skippedOversizedCount+=Number(summary.skippedOversizedCount??0)
        if(end===cutoff)return segmented?{...summary,pages,rows,changed,inserted,updated,unchanged,sameTimeChanged,...(skippedOversizedCount?{skippedOversizedCount}:{})}:summary
        checkpoint=end
        end=checkpoint+segmentSize<cutoff?checkpoint+segmentSize:cutoff
      }
    })
  }
}
